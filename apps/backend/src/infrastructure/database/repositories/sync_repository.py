import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import UUID, uuid4

from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from src.domain.entities.store_permissions import StorePermission, role_can
from src.application.dto.sync_dto import (
    ProductSyncPayloadDTO,
    SaleSyncPayloadDTO,
    StockMovementSyncPayloadDTO,
    SyncChangeDTO,
    SyncChangeResultDTO,
    SyncEntity,
    SyncErrorDTO,
    SyncOperation,
    SyncPullChangeDTO,
    SyncResultStatus,
)
from src.application.exceptions import ApplicationError
from src.application.use_cases.sales.create_sale import (
    CreateSaleInput,
    CreateSaleUseCase,
    SaleItemInput,
)
from src.domain.entities.store_access import OfflineCutoff
from src.domain.repositories.sync_repository import ISyncRepository
from src.infrastructure.database.branch_defaults import use_branch
from src.infrastructure.database.models.branch_model import BranchModel
from src.infrastructure.database.models.held_sync_change_model import HeldSyncChangeModel
from src.infrastructure.database.models.membership_model import MembershipBranchModel, MembershipModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.product_stock_model import ProductStockModel
from src.infrastructure.database.models.sale_model import SaleModel
from src.infrastructure.database.models.stock_movement_model import StockMovementModel
from src.infrastructure.database.models.sync_change_model import SyncChangeModel
from src.infrastructure.database.repositories import batch_ledger
from src.infrastructure.database.repositories.product_repository import ProductRepository
from src.infrastructure.database.repositories.sale_repository import SaleRepository
from src.infrastructure.database.repositories.store_business_day_repository import (
    StoreBusinessDayRepository,
)
from src.infrastructure.database.repositories.store_location_repository import (
    StoreLocationRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.stock_source import (
    min_stock_column,
    stock_changed_since,
    stock_column,
    stock_version_column,
)



# Estados finales: reenviar el mismo cambio no lo aplica de nuevo.
# Hasta la Fase 3 el stock se escribe en `products.stock` (= la Principal, trigger de la
# 057). Una venta o un ajuste de otra sucursal descontaría el stock de la Principal: se
# guarda "por revisar" en el equipo, nunca se pierde. Hoy no hay otras sucursales.
BRANCH_NOT_READY_DETAIL = (
    "Esta sucursal todavía no puede registrar ventas ni stock sin conexión. "
    "La venta queda guardada en el equipo."
)
LEGACY_STOCK_REASON = "Stock fijado desde una app anterior"

_APPLIED_STATUSES = frozenset({SyncResultStatus.ACCEPTED.value, SyncResultStatus.DUPLICATE.value})

logger = logging.getLogger(__name__)

class SyncRepository(ISyncRepository):
    def __init__(self, session: AsyncSession):
        self._session = session
        # Sucursal del envío en curso (Fase 1d); None = la regla de siempre (la única).
        self._branch_id: UUID | None = None
        self._branch_is_primary = True

    @asynccontextmanager
    async def _in_branch(self, store_id: UUID, branch_id: UUID | None) -> AsyncIterator[None]:
        """Lo que se guarde mientras dure el bloque es de `branch_id` (branch_defaults)."""
        previous = (self._branch_id, self._branch_is_primary)
        self._branch_id = branch_id
        self._branch_is_primary = await self._is_primary(store_id, branch_id)
        try:
            with use_branch(self._session, store_id, branch_id):
                yield
        finally:
            self._branch_id, self._branch_is_primary = previous

    async def _is_primary(self, store_id: UUID, branch_id: UUID | None) -> bool:
        if branch_id is None:
            return True
        row = (
            await self._session.execute(
                select(BranchModel.is_primary).where(BranchModel.id == branch_id, BranchModel.store_id == store_id)
            )
        ).first()
        return bool(row and row[0])

    async def get_updates_since(
        self,
        store_id: UUID,
        since: datetime,
        *,
        include_cost: bool = True,
        branch_id: UUID | None = None,
    ) -> list[SyncPullChangeDTO]:
        changes: list[SyncPullChangeDTO] = []

        # Fase 1d: el stock es el de la sucursal de la petición, y un producto llega también
        # si solo cambió su stock ahí (product_stock.updated_at), no solo el catálogo.
        product_result = await self._session.execute(
            select(
                ProductModel,
                stock_column(branch_id).label("current_stock"),
                min_stock_column(branch_id).label("current_min_stock"),
                stock_version_column(branch_id).label("stock_version"),
            ).where(
                ProductModel.store_id == store_id,
                (ProductModel.updated_at > since) | stock_changed_since(since, branch_id),
            )
        )
        # Stock de la fuente elegida (STOCK_READ_SOURCE, stock_source.py).
        rows = product_result.all()
        products = [row[0] for row in rows]
        current_stock = {row[0].id: (row[1], row[2], row[3]) for row in rows}
        # El POS sin conexion muestra donde esta cada producto.
        locations = await StoreLocationRepository(self._session).for_products(
            store_id, [product.id for product in products if product.deleted_at is None]
        )
        for product in products:
            changes.append(
                SyncPullChangeDTO(
                    entity=SyncEntity.PRODUCT,
                    operation=SyncOperation.DELETE if product.deleted_at else SyncOperation.UPSERT,
                    entity_id=product.id,
                    server_version=product.version,
                    server_updated_at=product.updated_at,
                    payload={
                        "id": str(product.id),
                        "name": product.name,
                        "price": str(product.price),
                        "stock": current_stock[product.id][0],
                        "category": product.category,
                        "min_stock": current_stock[product.id][1],
                        "unit": product.unit,
                        "sku": product.sku,
                        "cost_price": (
                            str(product.cost_price) if include_cost and product.cost_price is not None else None
                        ),
                        "photo_url": product.photo_url,
                        "qr_code": product.qr_code,
                        # El POS sin conexion calcula el precio con descuento.
                        "discount_type": product.discount_type,
                        "discount_value": str(product.discount_value or 0),
                        "discount_ends_at": product.discount_ends_at,
                        "deleted_at": product.deleted_at,
                        # Fase 1d: de qué sucursal es "stock" y su versión (sube con cada cambio).
                        "branch_id": str(branch_id) if branch_id else None,
                        "stock_version": current_stock[product.id][2],
                        "locations": [
                            {"label": link.location.label, "kind": link.kind.value}
                            for link in locations.get(product.id, [])
                        ],
                    },
                )
            )

        sale_result = await self._session.execute(
            select(SaleModel)
            .where(
                SaleModel.store_id == store_id,
                SaleModel.updated_at > since,
                SaleModel.deleted_at.is_(None),
                *([SaleModel.branch_id == branch_id] if branch_id else []),
            )
            .options(selectinload(SaleModel.items))
        )
        for sale in sale_result.scalars().all():
            changes.append(
                SyncPullChangeDTO(
                    entity=SyncEntity.SALE,
                    operation=SyncOperation.CREATE,
                    entity_id=sale.id,
                    server_version=sale.version,
                    server_updated_at=sale.updated_at,
                    payload={
                        "id": str(sale.id),
                        "device_id": sale.device_id,
                        "customer_name": sale.customer_name,
                        "total": str(sale.total),
                        "payment_method": sale.payment_method,
                        "status": sale.status,
                        "created_at": sale.created_at,
                        "items": [
                            {
                                "product_id": str(item.product_id),
                                "product_name": item.product_name,
                                "quantity": item.quantity,
                                "unit_price": str(item.unit_price),
                                "subtotal": str(item.subtotal),
                            }
                            for item in sale.items
                        ],
                    },
                )
            )

        movement_result = await self._session.execute(
            select(StockMovementModel).where(
                StockMovementModel.store_id == store_id,
                StockMovementModel.created_at > since,
                *([StockMovementModel.branch_id == branch_id] if branch_id else []),
            )
        )
        for movement in movement_result.scalars().all():
            changes.append(
                SyncPullChangeDTO(
                    entity=SyncEntity.STOCK_MOVEMENT,
                    operation=SyncOperation.CREATE,
                    entity_id=movement.id,
                    server_version=None,
                    server_updated_at=movement.created_at,
                    payload={
                        "id": str(movement.id),
                        "product_id": str(movement.product_id),
                        "sale_id": str(movement.sale_id) if movement.sale_id else None,
                        "movement_type": movement.movement_type,
                        "quantity_delta": movement.quantity_delta,
                        "stock_after": movement.stock_after,
                        "reason": movement.reason,
                        "device_id": movement.device_id,
                        "created_at": movement.created_at,
                    },
                )
            )

        return sorted(changes, key=lambda item: self._datetime_sort_key(item.server_updated_at))

    async def push_changes(
        self,
        store_id: UUID,
        device_id: str,
        changes: list[SyncChangeDTO],
        user_id: UUID | None = None,
        user_role: str | None = None,
        *,
        cutoff: OfflineCutoff | None = None,
        branch_id: UUID | None = None,
    ) -> list[SyncChangeResultDTO]:
        async with self._in_branch(store_id, branch_id):
            return await self._push_changes(store_id, device_id, changes, user_id, user_role, cutoff)

    async def _push_changes(
        self,
        store_id: UUID,
        device_id: str,
        changes: list[SyncChangeDTO],
        user_id: UUID | None,
        user_role: str | None,
        cutoff: OfflineCutoff | None,
    ) -> list[SyncChangeResultDTO]:
        results: list[SyncChangeResultDTO] = []
        for change in changes:
            previous = await self._get_processed_change(store_id, device_id, change.client_change_id)
            if previous is not None and previous.status in _APPLIED_STATUSES:
                results.append(self._duplicate_result(change, previous))
                continue

            if await self._get_held_change(store_id, device_id, change.client_change_id) is not None:
                # Ya esta a salvo en espera: se aplica al reactivar, no ahora.
                results.append(self._result(change, SyncResultStatus.HELD, None, None))
                continue

            if cutoff is not None and not cutoff.accepts(change.client_created_at):
                results.append(await self._hold_or_reject(store_id, device_id, user_id, user_role, change))
                continue

            # Un cambio que antes quedo en conflicto o rechazado se vuelve a
            # intentar (el usuario lo reintenta tras abrir la jornada, reponer
            # stock...). Antes respondia "duplicate" y la venta se perdia.
            result = await self._apply_change(store_id, device_id, user_id, user_role, change)
            await self._record_processed_change(store_id, device_id, change, result, previous=previous)
            results.append(result)

        await self._session.flush()
        return results

    async def _apply_change(
        self,
        store_id: UUID,
        device_id: str,
        user_id: UUID | None,
        user_role: str | None,
        change: SyncChangeDTO,
    ) -> SyncChangeResultDTO:
        # Editar el catalogo (crear/actualizar/borrar productos) es una accion
        # de owner en el resto de la API (ver StorePermission.CATALOG_EDIT en products.py) —
        # el push offline no debe ser una via alterna para que un cajero
        # cambie precio/costo/sku saltandose esa restriccion.
        if change.entity == SyncEntity.PRODUCT and not role_can(user_role, StorePermission.CATALOG_EDIT):
            return self._error_result(
                change,
                SyncResultStatus.REJECTED,
                "forbidden",
                "Solo el propietario de la tienda puede editar el catálogo",
            )
        # Lo mismo con el stock (Fase 1d): en el resto de la API ajustarlo pide
        # `stock.adjust`; el envío sin conexión no puede ser otra puerta.
        if change.entity == SyncEntity.STOCK_MOVEMENT and not role_can(user_role, StorePermission.STOCK_ADJUST):
            return self._error_result(
                change,
                SyncResultStatus.REJECTED,
                "forbidden",
                "Solo el propietario de la tienda puede ajustar el stock",
            )
        if not self._branch_is_primary and change.entity in (SyncEntity.SALE, SyncEntity.STOCK_MOVEMENT):
            return self._error_result(change, SyncResultStatus.CONFLICT, "branch_not_ready", BRANCH_NOT_READY_DETAIL)
        try:
            if change.entity == SyncEntity.PRODUCT and change.operation == SyncOperation.UPSERT:
                # En un SAVEPOINT: si el nombre, SKU o codigo ya lo usa otro producto de la
                # tienda, ese cambio queda en conflicto y el resto del envio sigue.
                try:
                    async with self._session.begin_nested():
                        version, updated_at = await self._apply_product_upsert(store_id, device_id, change)
                except IntegrityError:
                    return self._error_result(
                        change,
                        SyncResultStatus.CONFLICT,
                        "conflict",
                        "El nombre, SKU o código ya lo usa otro producto de la tienda",
                    )
                return self._result(change, SyncResultStatus.ACCEPTED, version, updated_at)
            if change.entity == SyncEntity.PRODUCT and change.operation == SyncOperation.DELETE:
                version, updated_at = await self._apply_product_delete(store_id, change)
                return self._result(change, SyncResultStatus.ACCEPTED, version, updated_at)
            if change.entity == SyncEntity.SALE and change.operation == SyncOperation.CREATE:
                version, updated_at = await self._apply_sale_create(store_id, device_id, user_id, change)
                return self._result(change, SyncResultStatus.ACCEPTED, version, updated_at)
            if change.entity == SyncEntity.STOCK_MOVEMENT and change.operation == SyncOperation.CREATE:
                version, updated_at = await self._apply_stock_movement_create(store_id, device_id, change)
                return self._result(change, SyncResultStatus.ACCEPTED, version, updated_at)
        except ValidationError as exc:
            return self._error_result(change, SyncResultStatus.REJECTED, "invalid_payload", str(exc))
        except ValueError as exc:
            return self._error_result(change, SyncResultStatus.CONFLICT, "conflict", str(exc))

        return self._error_result(
            change,
            SyncResultStatus.REJECTED,
            "unsupported_change",
            f"{change.entity}.{change.operation} is not supported",
        )

    async def _apply_product_upsert(
        self, store_id: UUID, device_id: str, change: SyncChangeDTO
    ) -> tuple[int, datetime]:
        payload = ProductSyncPayloadDTO.model_validate(change.payload)
        model = await self._session.get(ProductModel, change.entity_id)
        if model is not None and model.store_id != store_id:
            raise ValueError("Producto pertenece a otra tienda")

        now = datetime.now(timezone.utc)
        previous_stock = None
        if model is None:
            model = ProductModel(id=change.entity_id, store_id=store_id)
            self._session.add(model)
            model.stock = payload.stock or 0
        else:
            previous_stock = model.stock or 0
            # Catálogo sin stock (Fase 1d): no se toca. Con stock (app anterior): se fija
            # contra la Principal y queda registrado como un cambio (+/−).
            if payload.stock is not None:
                model.stock = payload.stock

        model.name = payload.name
        model.price = payload.price
        model.category = payload.category
        model.min_stock = payload.min_stock
        model.unit = payload.unit
        model.sku = payload.sku
        model.cost_price = payload.cost_price
        model.photo_url = payload.photo_url
        model.qr_code = payload.qr_code
        model.is_active = True
        model.deleted_at = None
        model.version = (model.version or 0) + 1
        model.updated_at = now
        await self._session.flush()
        if previous_stock is not None and payload.stock is not None and payload.stock != previous_stock:
            delta = payload.stock - previous_stock
            movement = StockMovementModel(
                id=uuid4(),
                store_id=store_id,
                product_id=model.id,
                movement_type="sync_stock_set",
                quantity_delta=delta,
                stock_after=payload.stock,
                reason=LEGACY_STOCK_REASON,
                device_id=device_id,
            )
            # Siempre de la Principal: el número que se fijó es `products.stock`.
            if not self._branch_is_primary:
                movement.branch_id = await self._primary_branch_id(store_id)
            self._session.add(movement)
            await self._session.flush()
            logger.info(
                "sync.legacy_stock_set store=%s product=%s delta=%s device=%s",
                store_id, model.id, delta, device_id,
            )
            if delta < 0:
                # Lo que bajó sale de los lotes igual que una venta, y los lotes nunca
                # suman más que el stock.
                await batch_ledger.consume(
                    self._session,
                    store_id=store_id,
                    product_id=model.id,
                    quantity=-delta,
                    stock_after=payload.stock,
                    movement_id=movement.id,
                    reason="sync_product_upsert",
                )
        return model.version, model.updated_at

    async def _primary_branch_id(self, store_id: UUID) -> UUID | None:
        return (
            await self._session.execute(
                select(BranchModel.id).where(BranchModel.store_id == store_id, BranchModel.is_primary.is_(True))
            )
        ).scalar_one_or_none()

    async def _stock_version(self, store_id: UUID, product_id: UUID) -> int | None:
        """Versión del stock del producto en la sucursal del envío (sin ella, la Principal)."""
        query = select(ProductStockModel.version).where(ProductStockModel.product_id == product_id)
        if self._branch_id is not None:
            query = query.where(ProductStockModel.branch_id == self._branch_id)
        else:
            query = query.join(BranchModel, BranchModel.id == ProductStockModel.branch_id).where(
                BranchModel.store_id == store_id, BranchModel.is_primary.is_(True)
            )
        return (await self._session.execute(query)).scalar_one_or_none()

    async def _apply_product_delete(self, store_id: UUID, change: SyncChangeDTO) -> tuple[int | None, datetime]:
        model = await self._session.get(ProductModel, change.entity_id)
        if model is None:
            raise ValueError("Producto no encontrado")
        if model.store_id != store_id:
            raise ValueError("Producto pertenece a otra tienda")

        now = datetime.now(timezone.utc)
        model.deleted_at = now
        model.is_active = False
        model.version = (model.version or 0) + 1
        model.updated_at = now
        await self._session.flush()
        return model.version, model.updated_at

    async def _apply_sale_create(
        self, store_id: UUID, device_id: str, user_id: UUID | None, change: SyncChangeDTO
    ) -> tuple[int, datetime]:
        payload = SaleSyncPayloadDTO.model_validate(change.payload)
        existing = await self._session.get(SaleModel, change.entity_id)
        if existing is not None:
            raise ValueError("Venta ya existe")

        # Quién hizo la venta en el equipo, si no es quien la envía (otra persona entró
        # después en el mismo equipo): queda a su nombre solo si trabaja en este negocio.
        author_id, synced_by = user_id, None
        sold_by = payload.sold_by_user_id
        if sold_by is not None and sold_by != user_id:
            if await self._works_here(store_id, sold_by):
                author_id, synced_by = sold_by, user_id
            else:
                logger.warning(
                    "sync.sale_author_rejected store=%s sale=%s sold_by=%s sender=%s",
                    store_id, change.entity_id, sold_by, user_id,
                )

        # Reutiliza exactamente la misma logica de negocio que la venta online
        # (resolucion de descuentos, jornada abierta, precio autoritativo del
        # servidor, descuento de stock) para que una venta creada offline y
        # sincronizada despues sea indistinguible de una creada en linea.
        use_case = CreateSaleUseCase(
            SaleRepository(self._session),
            ProductRepository(self._session),
            StoreBusinessDayRepository(self._session),
            StoreRepository(self._session),
        )
        try:
            sale = await use_case.execute(
                CreateSaleInput(
                    store_id=store_id,
                    user_id=author_id,
                    items=[
                        SaleItemInput(product_id=item.product_id, quantity=item.quantity)
                        for item in payload.items
                    ],
                    payment_method=payload.payment_method,
                    device_id=device_id,
                    customer_name=payload.customer_name,
                    discount_type=payload.discount_type,
                    discount_value=payload.discount_value,
                    discount_source_override=payload.discount_source_override,
                    sale_id=change.entity_id,
                    created_at=payload.created_at,
                )
            )
        except ApplicationError as exc:
            raise ValueError(exc.detail) from exc

        model = await self._session.get(SaleModel, sale.id)
        if synced_by is not None:
            model.synced_by_user_id = synced_by
            await self._session.flush()
        return model.version, model.updated_at

    async def _works_here(self, store_id: UUID, user_id: UUID) -> bool:
        """Tiene (o tuvo: pudo dejar de trabajar después de vender) membresía en el negocio
        y puede vender en la sucursal de la venta (la del envío, Fase 1d) si está activa;
        sin sucursal en el envío, en alguna sucursal activa."""
        membership = (
            await self._session.execute(
                select(MembershipModel.id, MembershipModel.role).where(
                    MembershipModel.store_id == store_id, MembershipModel.user_id == user_id
                )
            )
        ).first()
        if membership is None:
            return False
        if membership.role == "owner":
            return True
        branch = await self._session.execute(
            select(MembershipBranchModel.branch_id)
            .join(BranchModel, BranchModel.id == MembershipBranchModel.branch_id)
            .where(
                MembershipBranchModel.membership_id == membership.id,
                BranchModel.is_active.is_(True),
                *([MembershipBranchModel.branch_id == self._branch_id] if self._branch_id else []),
            )
            .limit(1)
        )
        return branch.first() is not None

    async def _apply_stock_movement_create(
        self, store_id: UUID, device_id: str, change: SyncChangeDTO
    ) -> tuple[int | None, datetime]:
        payload = StockMovementSyncPayloadDTO.model_validate(change.payload)
        if change.entity_id != payload.product_id:
            raise ValueError("entity_id debe coincidir con product_id")
        if payload.branch_id is not None and payload.branch_id != (self._branch_id or await self._primary_branch_id(store_id)):
            raise ValueError("El cambio de stock es de otra sucursal")

        product = await self._session.get(ProductModel, payload.product_id)
        if product is None or product.store_id != store_id or product.deleted_at is not None:
            raise ValueError("Producto no encontrado")
        if product.stock + payload.quantity_delta < 0:
            raise ValueError(f"Stock insuficiente: {product.stock} < {abs(payload.quantity_delta)}")

        now = datetime.now(timezone.utc)
        product.stock += payload.quantity_delta
        product.version = (product.version or 0) + 1
        product.updated_at = now
        movement = StockMovementModel(
            id=uuid4(),
            store_id=store_id,
            product_id=product.id,
            movement_type=payload.movement_type,
            quantity_delta=payload.quantity_delta,
            stock_after=product.stock,
            reason=payload.reason,
            device_id=device_id,
        )
        self._session.add(movement)
        await self._session.flush()
        if payload.quantity_delta < 0:
            await batch_ledger.consume(
                self._session,
                store_id=store_id,
                product_id=product.id,
                quantity=-payload.quantity_delta,
                stock_after=product.stock,
                movement_id=movement.id,
                reason=payload.movement_type,
            )
        return await self._stock_version(store_id, product.id), movement.created_at

    async def _hold_or_reject(
        self,
        store_id: UUID,
        device_id: str,
        user_id: UUID | None,
        user_role: str | None,
        change: SyncChangeDTO,
    ) -> SyncChangeResultDTO:
        """Cambio hecho despues del corte de una tienda en consulta.

        Una venta se guarda completa y queda en espera (no toca stock ni caja).
        Cualquier otro cambio (catalogo, stock) se rechaza sin registrarlo, asi
        el celular puede reenviarlo cuando la tienda se reactive.
        """
        if change.entity == SyncEntity.SALE and change.operation == SyncOperation.CREATE:
            row = await self._get_held_change(store_id, device_id, change.client_change_id, any_status=True)
            if row is None:
                row = HeldSyncChangeModel(
                    store_id=store_id, device_id=device_id, client_change_id=change.client_change_id
                )
                self._session.add(row)
            # Si ya estuvo en espera y quedo en conflicto, vuelve a esperar.
            row.entity = change.entity.value
            row.operation = change.operation.value
            row.entity_id = change.entity_id
            row.payload = change.model_dump(mode="json")["payload"]
            row.client_created_at = change.client_created_at
            row.user_id = user_id
            row.user_role = user_role
            row.status = "held"
            row.error_detail = None
            row.resolved_at = None
            await self._session.flush()
            return self._result(change, SyncResultStatus.HELD, None, None)
        return self._error_result(
            change,
            SyncResultStatus.REJECTED,
            "subscription_read_only",
            "La tienda está en modo consulta: este cambio se podrá enviar al renovar el plan.",
        )

    async def apply_held_changes(self, store_id: UUID) -> int:
        """Aplica en orden las ventas en espera de una tienda con acceso completo.

        Necesita una jornada abierta (igual que cualquier venta): si no hay,
        siguen en espera y se aplican en el proximo envio o al abrir la jornada.
        Una venta que falla (p. ej. producto borrado) queda como conflicto para
        revisar, como cualquier venta sin conexion; nunca se borra.
        """
        held_rows = list(
            (
                await self._session.execute(
                    select(HeldSyncChangeModel)
                    .where(HeldSyncChangeModel.store_id == store_id, HeldSyncChangeModel.status == "held")
                    .order_by(HeldSyncChangeModel.client_created_at, HeldSyncChangeModel.created_at)
                )
            ).scalars()
        )
        if not held_rows:
            return 0
        if await StoreBusinessDayRepository(self._session).get_open_by_store(store_id) is None:
            return 0

        for row in held_rows:
            change = SyncChangeDTO(
                client_change_id=row.client_change_id,
                entity=SyncEntity(row.entity),
                operation=SyncOperation(row.operation),
                entity_id=row.entity_id,
                client_created_at=row.client_created_at,
                payload=row.payload,
            )
            # Cada venta en espera en su sucursal (la del envío en que quedó guardada).
            async with self._in_branch(store_id, row.branch_id):
                async with self._session.begin_nested():
                    result = await self._apply_change(store_id, row.device_id, row.user_id, row.user_role, change)
                await self._record_processed_change(store_id, row.device_id, change, result)
            row.status = "applied" if result.status == SyncResultStatus.ACCEPTED else "conflict"
            row.error_detail = result.error.detail if result.error else None
            row.resolved_at = datetime.now(timezone.utc)
        await self._session.flush()
        return len(held_rows)

    async def _get_held_change(
        self, store_id: UUID, device_id: str, client_change_id: str, *, any_status: bool = False
    ) -> HeldSyncChangeModel | None:
        filters = [
            HeldSyncChangeModel.store_id == store_id,
            HeldSyncChangeModel.device_id == device_id,
            HeldSyncChangeModel.client_change_id == client_change_id,
        ]
        if not any_status:
            filters.append(HeldSyncChangeModel.status == "held")
        result = await self._session.execute(select(HeldSyncChangeModel).where(*filters))
        return result.scalar_one_or_none()

    async def _get_processed_change(
        self,
        store_id: UUID,
        device_id: str,
        client_change_id: str,
    ) -> SyncChangeModel | None:
        result = await self._session.execute(
            select(SyncChangeModel).where(
                SyncChangeModel.store_id == store_id,
                SyncChangeModel.device_id == device_id,
                SyncChangeModel.client_change_id == client_change_id,
            )
        )
        return result.scalar_one_or_none()

    async def _record_processed_change(
        self,
        store_id: UUID,
        device_id: str,
        change: SyncChangeDTO,
        result: SyncChangeResultDTO,
        previous: SyncChangeModel | None = None,
    ) -> None:
        if previous is not None:
            previous.status = result.status.value
            previous.error_code = result.error.code if result.error else None
            previous.error_detail = result.error.detail if result.error else None
            previous.server_version = result.server_version
            previous.server_updated_at = result.server_updated_at
            previous.processed_at = datetime.now(timezone.utc)
            await self._session.flush()
            return
        self._session.add(
            SyncChangeModel(
                store_id=store_id,
                device_id=device_id,
                client_change_id=change.client_change_id,
                entity=change.entity.value,
                operation=change.operation.value,
                entity_id=change.entity_id,
                status=result.status.value,
                error_code=result.error.code if result.error else None,
                error_detail=result.error.detail if result.error else None,
                server_version=result.server_version,
                server_updated_at=result.server_updated_at,
                client_created_at=change.client_created_at,
            )
        )
        await self._session.flush()

    def _duplicate_result(self, change: SyncChangeDTO, existing: SyncChangeModel) -> SyncChangeResultDTO:
        return SyncChangeResultDTO(
            client_change_id=change.client_change_id,
            entity=SyncEntity(existing.entity),
            operation=SyncOperation(existing.operation),
            entity_id=existing.entity_id,
            status=SyncResultStatus.DUPLICATE,
            server_version=existing.server_version,
            server_updated_at=existing.server_updated_at,
            error=SyncErrorDTO(code=existing.error_code, detail=existing.error_detail)
            if existing.error_code and existing.error_detail
            else None,
        )

    def _result(
        self,
        change: SyncChangeDTO,
        status: SyncResultStatus,
        server_version: int | None,
        server_updated_at: datetime | None,
    ) -> SyncChangeResultDTO:
        return SyncChangeResultDTO(
            client_change_id=change.client_change_id,
            entity=change.entity,
            operation=change.operation,
            entity_id=change.entity_id,
            status=status,
            server_version=server_version,
            server_updated_at=server_updated_at,
        )

    def _error_result(
        self,
        change: SyncChangeDTO,
        status: SyncResultStatus,
        code: str,
        detail: str,
    ) -> SyncChangeResultDTO:
        return SyncChangeResultDTO(
            client_change_id=change.client_change_id,
            entity=change.entity,
            operation=change.operation,
            entity_id=change.entity_id,
            status=status,
            error=SyncErrorDTO(code=code, detail=detail),
        )

    def _datetime_sort_key(self, value: datetime) -> float:
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.timestamp()
