from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.application.exceptions import ConflictError, StockConflictError
from src.domain.entities.product import Product
from src.domain.entities.product_batch import NewBatch
from src.domain.entities.stock_transfer import TransferItemBatch
from src.domain.repositories.product_repository import IProductRepository
from src.infrastructure.database import branch_stock
from src.infrastructure.database.branch_defaults import BranchScope, branch_filter, request_branch
from src.infrastructure.database.models.product_batch_model import ProductBatchModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.product_stock_model import ProductStockModel
from src.infrastructure.database.models.sale_model import SaleItemModel, SaleModel
from src.infrastructure.database.models.stock_movement_model import StockMovementModel
from src.infrastructure.database.models.stock_transfer_model import StockTransferItemModel, StockTransferModel
from src.infrastructure.database.repositories import batch_ledger
from src.infrastructure.database.text_search import contains_folded
from src.infrastructure.database.stock_source import DEFAULT_MIN_STOCK, min_stock_column, stock_column

# Ventana del orden "Mas pedidos" del catalogo publico.
POPULAR_WINDOW_DAYS = 90


def live_discount_filters(now: datetime | None = None) -> list:
    """Un descuento vigente: tiene tipo y valor, y no tiene fin o todavía no terminó."""
    now = now or datetime.now(UTC)
    return [
        ProductModel.discount_type.is_not(None),
        ProductModel.discount_value > 0,
        or_(ProductModel.discount_ends_at.is_(None), ProductModel.discount_ends_at > now),
    ]


class ProductRepository(IProductRepository):
    def __init__(self, session: AsyncSession):
        self._session = session
        # El último movimiento de stock que guardó `update_stock` (lo usa la sincronización).
        self.last_movement: StockMovementModel | None = None

    async def save(self, product: Product) -> Product:
        """Guarda el catálogo del producto.

        El stock y el mínimo que trae `product` son los de la sucursal de la petición
        (así se leyó). Viven solo en `product_stock`, también los de la Principal (Fases 6a
        y 6c):

        - Un producto que ya existe **no cambia su stock** al guardarse (solo con cambios
          +/−, `update_stock`); su mínimo va a la fila de la sucursal, **antes** de tocar
          `products` (orden de bloqueo de `branch_stock.py`).
        - Uno nuevo entra con su stock inicial en la sucursal de la petición; la Principal
          toma su mínimo (es el que hereda una sucursal sin fila).
        """
        scope = await branch_stock.write_branch(self._session, product.store_id)
        model = await self._session.get(ProductModel, product.id)
        is_new = model is None
        if not is_new:
            await branch_stock.set_min_stock(
                self._session,
                store_id=product.store_id,
                product_id=product.id,
                branch_id=scope.branch_id,
                min_stock=product.min_stock,
            )
        else:
            model = ProductModel(id=product.id, store_id=product.store_id)
            self._session.add(model)
        model.name = product.name
        model.price = product.price
        model.category_id = product.category_id
        model.category = product.category
        model.sku = product.sku
        model.unit = product.unit
        model.photo_url = product.photo_url
        model.qr_code = product.qr_code
        model.cost_price = product.cost_price
        model.is_active = product.is_active
        model.version = product.version
        model.discount_type = product.discount_type
        model.discount_value = product.discount_value
        model.discount_ends_at = product.discount_ends_at
        model.updated_at = datetime.now(UTC)
        await self._session.flush()
        if is_new:
            await self._initial_stock(product, scope)
        return product

    async def _initial_stock(self, product: Product, scope: BranchScope) -> None:
        """Producto nuevo (la fila de `products` ya existe, por la FK): nace con su stock en la
        sucursal de la petición y 0 en la Principal si es otra; las dos con su mínimo."""
        primary_id = scope.branch_id if scope.is_primary else await branch_stock.primary_branch(self._session, product.store_id)
        rows = {primary_id: 0, scope.branch_id: product.stock}
        for branch_id, quantity in rows.items():
            await branch_stock.initial_row(
                self._session,
                store_id=product.store_id,
                product_id=product.id,
                branch_id=branch_id,
                quantity=quantity,
                min_stock=product.min_stock,
            )

    def _scope(self, store_id: UUID) -> BranchScope | None:
        """Sucursal de la petición (Fase 3a): su stock y su mínimo. Sin contexto (catálogo
        público), la Principal."""
        return request_branch(self._session, store_id)

    def _select(self, store_id: UUID):
        """Productos con el stock de la sucursal de la petición (stock_source.py)."""
        scope = self._scope(store_id)
        return select(
            ProductModel,
            stock_column(scope).label("current_stock"),
            min_stock_column(scope).label("current_min_stock"),
        )

    def _entities(self, result) -> list[Product]:
        return [self._to_entity(model, stock, min_stock) for model, stock, min_stock in result.all()]

    def _entity_or_none(self, result) -> Product | None:
        row = result.one_or_none()
        return self._to_entity(*row) if row else None

    def _to_entity(self, model: ProductModel, stock: int, min_stock: int) -> Product:
        """Stock y mínimo siempre de `product_stock` (los de la sucursal). Sin fila: 0 y el
        mínimo por defecto."""
        return Product(
            id=model.id,
            store_id=model.store_id,
            name=model.name,
            price=model.price,
            stock=int(stock or 0),
            min_stock=int(min_stock if min_stock is not None else DEFAULT_MIN_STOCK),
            category_id=model.category_id,
            category=model.category,
            sku=model.sku,
            unit=model.unit,
            photo_url=model.photo_url,
            qr_code=model.qr_code,
            cost_price=model.cost_price,
            is_active=model.is_active,
            version=model.version,
            discount_type=model.discount_type,
            discount_value=model.discount_value or Decimal(0),
            discount_ends_at=model.discount_ends_at,
        )

    async def get_by_ids(self, store_id: UUID, product_ids: list[UUID]) -> list[Product]:
        result = await self._session.execute(
            self._select(store_id).where(
                ProductModel.store_id == store_id,
                ProductModel.id.in_(product_ids),
                ProductModel.deleted_at.is_(None),
            )
        )
        return self._entities(result)

    async def find_by_codes(self, store_id: UUID, codes: list[str]) -> dict[str, list[tuple[UUID, str, bool]]]:
        """Fase 4c: los productos (id, nombre, activo) de cada código, por SKU o código de
        barras. Un código puede dar dos productos (el SKU de uno es el código de otro): quien
        llama lo marca como error, nunca elige."""
        found: dict[str, list[tuple[UUID, str, bool]]] = {}
        if not codes:
            return found
        rows = await self._session.execute(
            select(ProductModel.id, ProductModel.name, ProductModel.is_active, ProductModel.sku, ProductModel.qr_code).where(
                ProductModel.store_id == store_id,
                ProductModel.deleted_at.is_(None),
                or_(ProductModel.sku.in_(codes), ProductModel.qr_code.in_(codes)),
            )
        )
        wanted = set(codes)
        for product_id, name, active, sku, qr_code in rows.all():
            for code in {sku, qr_code}:
                if code in wanted:
                    found.setdefault(code, [])
                    if all(existing[0] != product_id for existing in found[code]):
                        found[code].append((product_id, name, bool(active)))
        return found

    async def quantities_at(self, store_id: UUID, product_ids: list[UUID], *, branch_id: UUID | None = None) -> dict[UUID, int]:
        """Fase 4c: cuánto hay de cada producto en una sucursal (`product_stock`)."""
        if not product_ids:
            return {}
        scope = await branch_stock.write_branch(self._session, store_id, branch_id)
        rows = await self._session.execute(
            select(ProductStockModel.product_id, ProductStockModel.quantity).where(
                ProductStockModel.branch_id == scope.branch_id, ProductStockModel.product_id.in_(product_ids)
            )
        )
        found = {product_id: int(quantity or 0) for product_id, quantity in rows.all()}
        return {product_id: found.get(product_id, 0) for product_id in product_ids}

    async def get_by_id(self, store_id: UUID, product_id: UUID) -> Product | None:
        result = await self._session.execute(
            self._select(store_id).where(
                ProductModel.store_id == store_id,
                ProductModel.id == product_id,
                ProductModel.deleted_at.is_(None),
            )
        )
        return self._entity_or_none(result)

    async def list_by_store(self, store_id: UUID) -> list[Product]:
        result = await self._session.execute(
            self._select(store_id).where(ProductModel.store_id == store_id, ProductModel.deleted_at.is_(None))
        )
        return self._entities(result)

    async def search(
        self,
        store_id: UUID,
        *,
        q: str | None = None,
        category: str | None = None,
        category_id: UUID | None = None,
        stock: str = "all",
        limit: int = 50,
        offset: int = 0,
        sort: str = "name",
        direction: str = "asc",
        today: date | None = None,
    ) -> tuple[list[Product], int]:
        filters = [ProductModel.store_id == store_id, ProductModel.deleted_at.is_(None)]
        if q:
            filters.append(
                or_(
                    contains_folded(ProductModel.name, q),
                    contains_folded(ProductModel.sku, q),
                    contains_folded(ProductModel.qr_code, q),
                )
            )
        if category:
            filters.append(ProductModel.category == category)
        if category_id:
            filters.append(ProductModel.category_id == category_id)
        if stock == "available":
            filters.append(stock_column(self._scope(store_id)) > 0)
        elif stock == "low":
            filters.append(stock_column(self._scope(store_id)) <= min_stock_column(self._scope(store_id)))
        elif stock == "out":
            filters.append(stock_column(self._scope(store_id)) <= 0)
        elif stock == "discount":
            filters.extend(live_discount_filters())
        elif stock == "expiring":
            # Vencidos o dentro del aviso, con unidades (mismo criterio que Inicio).
            filters.append(
                ProductModel.id.in_(
                    select(ProductBatchModel.product_id).where(
                        ProductBatchModel.store_id == store_id,
                        *branch_filter(self._session, store_id, ProductBatchModel.branch_id),
                        ProductBatchModel.quantity_remaining > 0,
                        ProductBatchModel.alert_on <= (today or date.today()),
                    )
                )
            )

        total_result = await self._session.execute(select(func.count()).select_from(ProductModel).where(*filters))
        total = int(total_result.scalar_one())

        sort_columns = {
            "name": ProductModel.name,
            "stock": stock_column(self._scope(store_id)),
            "updated_at": ProductModel.updated_at,
            "price": ProductModel.price,
        }
        sort_column = sort_columns.get(sort, ProductModel.name)
        order_by = sort_column.desc() if direction == "desc" else sort_column.asc()

        result = await self._session.execute(
            self._select(store_id)
            .where(*filters)
            .order_by(order_by, ProductModel.id.asc())
            .limit(limit)
            .offset(offset)
        )
        return self._entities(result), total

    async def list_public(
        self,
        store_id: UUID,
        *,
        q: str | None = None,
        category_id: UUID | None = None,
        on_sale: bool = False,
        in_stock_only: bool = False,
        sort: str = "name",
        limit: int = 24,
        offset: int = 0,
    ) -> tuple[list[Product], int]:
        filters = [
            ProductModel.store_id == store_id,
            ProductModel.deleted_at.is_(None),
            ProductModel.is_active.is_(True),
        ]
        if q:
            filters.append(contains_folded(ProductModel.name, q))
        if category_id:
            filters.append(ProductModel.category_id == category_id)
        if in_stock_only:
            filters.append(stock_column(self._scope(store_id)) > 0)
        if on_sale:
            filters.append(ProductModel.discount_type.isnot(None))
            filters.append(
                or_(
                    ProductModel.discount_ends_at.is_(None),
                    ProductModel.discount_ends_at > datetime.now(UTC),
                )
            )

        total_result = await self._session.execute(select(func.count()).select_from(ProductModel).where(*filters))
        total = int(total_result.scalar_one())

        query = self._select(store_id).where(*filters)
        if sort == "popular":
            # Unidades vendidas en los ultimos 90 dias (ventas completadas). Solo
            # ordena: la cantidad nunca sale del backend.
            sold = (
                select(SaleItemModel.product_id, func.sum(SaleItemModel.quantity).label("units"))
                .join(SaleModel, SaleModel.id == SaleItemModel.sale_id)
                .where(
                    SaleModel.store_id == store_id,
                    SaleModel.status == "completed",
                    SaleModel.deleted_at.is_(None),
                    SaleModel.created_at >= datetime.now(UTC) - timedelta(days=POPULAR_WINDOW_DAYS),
                )
                .group_by(SaleItemModel.product_id)
                .subquery()
            )
            query = query.outerjoin(sold, sold.c.product_id == ProductModel.id).order_by(
                func.coalesce(sold.c.units, 0).desc(), ProductModel.name.asc()
            )
        else:
            sort_columns = {
                "name": ProductModel.name.asc(),
                "price_asc": ProductModel.price.asc(),
                "price_desc": ProductModel.price.desc(),
            }
            query = query.order_by(sort_columns.get(sort, ProductModel.name.asc()))

        result = await self._session.execute(
            query.order_by(ProductModel.id.asc()).limit(limit).offset(offset)
        )
        return self._entities(result), total

    async def list_public_by_ids(
        self, store_id: UUID, product_ids: list[UUID], *, in_stock_only: bool = False
    ) -> list[Product]:
        if not product_ids:
            return []
        filters = [
            ProductModel.store_id == store_id,
            ProductModel.id.in_(product_ids),
            ProductModel.deleted_at.is_(None),
            ProductModel.is_active.is_(True),
        ]
        if in_stock_only:
            filters.append(stock_column(self._scope(store_id)) > 0)
        result = await self._session.execute(self._select(store_id).where(*filters))
        by_id = {product.id: product for product in self._entities(result)}
        # En el orden que eligio el dueno, no en el de la base.
        return [by_id[pid] for pid in product_ids if pid in by_id]

    async def get_public_by_id(self, store_id: UUID, product_id: UUID) -> Product | None:
        result = await self._session.execute(
            self._select(store_id).where(
                ProductModel.store_id == store_id,
                ProductModel.id == product_id,
                ProductModel.deleted_at.is_(None),
                ProductModel.is_active.is_(True),
            )
        )
        return self._entity_or_none(result)

    async def get_by_qr_code(self, store_id: UUID, qr_code: str) -> Product | None:
        result = await self._session.execute(
            self._select(store_id).where(
                ProductModel.store_id == store_id,
                ProductModel.qr_code == qr_code,
                ProductModel.deleted_at.is_(None),
            )
        )
        return self._entity_or_none(result)

    async def qr_code_exists(self, store_id: UUID, qr_code: str, exclude_product_id: UUID | None = None) -> bool:
        # Unico por tienda: el mismo codigo de barras puede estar en dos tiendas.
        filters = [
            ProductModel.store_id == store_id,
            ProductModel.qr_code == qr_code,
            ProductModel.deleted_at.is_(None),
        ]
        if exclude_product_id is not None:
            filters.append(ProductModel.id != exclude_product_id)
        result = await self._session.execute(select(func.count()).select_from(ProductModel).where(*filters))
        return int(result.scalar_one()) > 0

    async def sku_exists(self, store_id: UUID, sku: str, exclude_product_id: UUID | None = None) -> bool:
        filters = [
            ProductModel.store_id == store_id,
            ProductModel.sku == sku,
            ProductModel.deleted_at.is_(None),
        ]
        if exclude_product_id is not None:
            filters.append(ProductModel.id != exclude_product_id)
        result = await self._session.execute(select(func.count()).select_from(ProductModel).where(*filters))
        return int(result.scalar_one()) > 0

    async def product_name_exists(self, store_id: UUID, name: str, unit: str, exclude_product_id: UUID | None = None) -> bool:
        filters = [
            ProductModel.store_id == store_id,
            ProductModel.name == name,
            ProductModel.unit == unit,
            ProductModel.deleted_at.is_(None),
        ]
        if exclude_product_id is not None:
            filters.append(ProductModel.id != exclude_product_id)
        result = await self._session.execute(select(func.count()).select_from(ProductModel).where(*filters))
        return int(result.scalar_one()) > 0

    async def skus_exist(self, store_id: UUID, skus: list[str]) -> set[str]:
        if not skus:
            return set()
        result = await self._session.execute(
            select(ProductModel.sku).where(
                ProductModel.store_id == store_id,
                ProductModel.sku.in_(skus),
                ProductModel.deleted_at.is_(None),
            )
        )
        return {row[0] for row in result.all()}

    async def qr_codes_exist(self, store_id: UUID, qr_codes: list[str]) -> set[str]:
        if not qr_codes:
            return set()
        result = await self._session.execute(
            select(ProductModel.qr_code).where(
                ProductModel.store_id == store_id,
                ProductModel.qr_code.in_(qr_codes),
                ProductModel.deleted_at.is_(None),
            )
        )
        return {row[0] for row in result.all()}

    async def names_exist(self, store_id: UUID, names: list[tuple[str, str]]) -> set[str]:
        if not names:
            return set()
        from sqlalchemy import tuple_
        result = await self._session.execute(
            select(ProductModel.name).where(
                ProductModel.store_id == store_id,
                tuple_(ProductModel.name, ProductModel.unit).in_(names),
                ProductModel.deleted_at.is_(None),
            )
        )
        return {row[0] for row in result.all()}

    async def list_low_stock(self, store_id: UUID, limit: int = 20) -> list[Product]:
        result = await self._session.execute(
            self._select(store_id)
            .where(
                ProductModel.store_id == store_id,
                ProductModel.deleted_at.is_(None),
                stock_column(self._scope(store_id)) <= min_stock_column(self._scope(store_id)),
            )
            .order_by(stock_column(self._scope(store_id)).asc(), ProductModel.name.asc())
            .limit(limit)
        )
        return self._entities(result)

    async def count_by_store(self, store_id: UUID) -> int:
        result = await self._session.execute(
            select(func.count()).select_from(ProductModel).where(
                ProductModel.store_id == store_id,
                ProductModel.deleted_at.is_(None),
            )
        )
        return int(result.scalar_one())

    async def count_low_stock(self, store_id: UUID) -> int:
        result = await self._session.execute(
            select(func.count()).select_from(ProductModel).where(
                ProductModel.store_id == store_id,
                ProductModel.deleted_at.is_(None),
                stock_column(self._scope(store_id)) <= min_stock_column(self._scope(store_id)),
            )
        )
        return int(result.scalar_one())

    async def count_out_of_stock(self, store_id: UUID) -> int:
        result = await self._session.execute(
            select(func.count()).select_from(ProductModel).where(
                ProductModel.store_id == store_id,
                ProductModel.deleted_at.is_(None),
                stock_column(self._scope(store_id)) <= 0,
            )
        )
        return int(result.scalar_one())

    async def discounts_ending(self, store_id: UUID, until: datetime, limit: int = 5) -> tuple[int, list[Product]]:
        filters = [
            ProductModel.store_id == store_id,
            ProductModel.deleted_at.is_(None),
            *live_discount_filters(),
            ProductModel.discount_ends_at.is_not(None),
            ProductModel.discount_ends_at <= until,
        ]
        total = await self._session.execute(select(func.count()).select_from(ProductModel).where(*filters))
        result = await self._session.execute(
            self._select(store_id)
            .where(*filters)
            .order_by(ProductModel.discount_ends_at.asc(), ProductModel.name.asc())
            .limit(limit)
        )
        return int(total.scalar_one()), self._entities(result)

    async def list_for_export(self, store_id: UUID) -> list[Product]:
        result = await self._session.execute(
            self._select(store_id)
            .where(ProductModel.store_id == store_id, ProductModel.deleted_at.is_(None))
            .order_by(ProductModel.name.asc(), ProductModel.id.asc())
        )
        return self._entities(result)

    async def delete(self, store_id: UUID, product_id: UUID) -> None:
        # Fase 4a: lo que está en camino tiene que llegar (o volver) a una sucursal.
        in_transit = await self._session.scalar(
            select(StockTransferItemModel.id)
            .join(StockTransferModel, StockTransferModel.id == StockTransferItemModel.transfer_id)
            .where(
                StockTransferItemModel.store_id == store_id,
                StockTransferItemModel.product_id == product_id,
                StockTransferModel.status == "sent",
            )
            .limit(1)
        )
        if in_transit is not None:
            raise ConflictError(
                "Este producto está en una transferencia en camino. Recíbela o cancélala antes de borrarlo.",
                {"code": "product_in_transit"},
            )
        result = await self._session.execute(
            select(ProductModel).where(ProductModel.store_id == store_id, ProductModel.id == product_id)
        )
        model = result.scalar_one_or_none()
        if model:
            model.deleted_at = datetime.now(UTC)
            model.is_active = False
            await self._session.flush()

    async def batch_update_stock(
        self,
        store_id: UUID,
        items: list[tuple[UUID, int, str, str | None, UUID | None, str | None]],
        *,
        sale_id: UUID | None = None,
        device_id: str | None = None,
        branch_id: UUID | None = None,
    ) -> None:
        await self.lock_stock_rows(store_id, [item[0] for item in items], branch_id=branch_id)
        for product_id, quantity, movement_type, reason, item_sale_id, item_device_id in items:
            await self.update_stock(
                store_id,
                product_id,
                quantity,
                movement_type=movement_type,
                reason=reason,
                sale_id=item_sale_id or sale_id,
                device_id=item_device_id or device_id,
                branch_id=branch_id,
            )

    async def lock_stock_rows(self, store_id: UUID, product_ids: list[UUID], *, branch_id: UUID | None = None) -> None:
        """Bloquea las filas de stock de varios productos **en orden de `product_id`** antes de
        cambiarlas (Fase 4a, §6.6 v2): una venta y una transferencia del mismo local nunca se
        esperan en cruz. Los cambios siguen en el orden de siempre (el del carrito), así lo
        que recibe la sincronización no cambia. Con un producto no hace falta."""
        ids = sorted(set(product_ids), key=str)
        if len(ids) < 2:
            return
        scope = await branch_stock.write_branch(self._session, store_id, branch_id)
        await branch_stock.lock_rows(self._session, product_ids=ids, branch_id=scope.branch_id)

    async def update_stock(
        self,
        store_id: UUID,
        product_id: UUID,
        quantity: int,
        *,
        movement_type: str,
        reason: str | None = None,
        sale_id: UUID | None = None,
        device_id: str | None = None,
        batch_id: UUID | None = None,
        new_batch: NewBatch | None = None,
        branch_id: UUID | None = None,
    ) -> Product:
        """Cambio (+/−) del stock de una sucursal: `branch_id` si se da (p. ej. la de la
        venta que se anula), si no la de la petición, si no la Principal."""
        if batch_id is not None and quantity >= 0:
            raise ValueError("Solo se elige un lote al descontar stock")
        if new_batch is not None and quantity <= 0:
            raise ValueError("Un lote nuevo solo entra con un ingreso de stock")
        scope = await branch_stock.write_branch(self._session, store_id, branch_id)
        model, stock_after, min_stock = await self._change_branch_stock(store_id, product_id, quantity, scope.branch_id)
        if scope.is_primary:
            # Como siempre en la Principal: el producto cambia de versión con su stock (el
            # contrato de la API y las apps anteriores lo esperan). Después del stock: orden
            # de bloqueo de branch_stock.py.
            await self._session.execute(
                update(ProductModel)
                .where(ProductModel.id == product_id)
                .values(version=ProductModel.version + 1, updated_at=datetime.now(UTC))
                .execution_options(synchronize_session=False)
            )
            await self._session.refresh(model, ["version", "updated_at"])
        entity = self._to_entity(model, stock_after, min_stock)
        movement_id = uuid4()
        self.last_movement = StockMovementModel(
            id=movement_id,
            store_id=store_id,
            branch_id=scope.branch_id,
            product_id=product_id,
            sale_id=sale_id,
            movement_type=movement_type,
            quantity_delta=quantity,
            stock_after=stock_after,
            reason=reason,
            device_id=device_id,
        )
        self._session.add(self.last_movement)
        await self._session.flush()
        await self._apply_to_batches(
            store_id,
            product_id,
            quantity,
            stock_after=stock_after,
            movement_type=movement_type,
            movement_id=movement_id,
            sale_id=sale_id,
            batch_id=batch_id,
            new_batch=new_batch,
            branch_id=scope.branch_id,
        )
        return entity

    async def move_out(
        self, store_id: UUID, product_id: UUID, quantity: int, *, branch_id: UUID, reason: str
    ) -> list[TransferItemBatch]:
        """Sale de la sucursal origen al enviar una transferencia (lotes por FEFO). Devuelve
        de qué lotes salió, con sus fechas."""
        await self.update_stock(
            store_id, product_id, -quantity, movement_type="transfer_out", reason=reason, branch_id=branch_id
        )
        taken = await batch_ledger.taken_by_movement(self._session, self.last_movement.id)
        return [
            TransferItemBatch(
                source_batch_id=batch.id,
                expires_on=batch.expires_on,
                alert_days=batch.alert_days,
                quantity=amount,
            )
            for batch, amount in taken
        ]

    async def move_in(
        self,
        store_id: UUID,
        product_id: UUID,
        quantity: int,
        *,
        branch_id: UUID,
        reason: str,
        batches: list[tuple[TransferItemBatch, int]],
    ) -> None:
        """Entra a la sucursal destino lo recibido; las partes con fecha vuelven a ser lotes
        con **la misma fecha** (el resto queda sin lote)."""
        if quantity <= 0:
            return
        await self.update_stock(
            store_id, product_id, quantity, movement_type="transfer_in", reason=reason, branch_id=branch_id
        )
        for batch, amount in batches:
            if amount > 0:
                await batch_ledger.add_batch(
                    self._session,
                    store_id=store_id,
                    product_id=product_id,
                    quantity=amount,
                    batch=NewBatch(expires_on=batch.expires_on, alert_days=batch.alert_days),
                    branch_id=branch_id,
                )
        await self._session.flush()

    async def move_back(
        self,
        store_id: UUID,
        product_id: UUID,
        quantity: int,
        *,
        branch_id: UUID,
        reason: str,
        batches: list[TransferItemBatch],
    ) -> None:
        """Cancelar una transferencia enviada: vuelve al origen, a los mismos lotes."""
        await self.update_stock(
            store_id, product_id, quantity, movement_type="transfer_cancel", reason=reason, branch_id=branch_id
        )
        await batch_ledger.return_to_batches(
            self._session,
            store_id=store_id,
            parts=[(batch.source_batch_id, batch.quantity) for batch in batches],
            movement_id=self.last_movement.id,
            reason="transfer_cancel",
        )

    async def _change_branch_stock(
        self, store_id: UUID, product_id: UUID, quantity: int, branch_id: UUID
    ) -> tuple[ProductModel, int, int]:
        """Solo la fila de la sucursal en `product_stock` (branch_stock.py), también la
        Principal (Fase 6a)."""
        model = await self._session.scalar(
            select(ProductModel).where(
                ProductModel.store_id == store_id,
                ProductModel.id == product_id,
                ProductModel.deleted_at.is_(None),
            )
        )
        if model is None:
            raise ValueError("Producto no encontrado")
        try:
            stock_after, min_stock = await branch_stock.change_stock(
                self._session,
                store_id=store_id,
                product_id=product_id,
                branch_id=branch_id,
                delta=quantity,
            )
        except branch_stock.BranchStockShortage as exc:
            raise StockConflictError(
                product_id=str(model.id),
                product_name=model.name,
                available_stock=exc.available,
                requested_quantity=abs(quantity),
            ) from exc
        return model, stock_after, min_stock

    async def _apply_to_batches(
        self,
        store_id: UUID,
        product_id: UUID,
        quantity: int,
        *,
        stock_after: int,
        movement_type: str,
        movement_id: UUID,
        sale_id: UUID | None,
        batch_id: UUID | None,
        new_batch: NewBatch | None,
        branch_id: UUID | None,
    ) -> None:
        """Lleva los lotes de la sucursal junto con su stock (ver batch_ledger)."""
        if quantity < 0:
            await batch_ledger.consume(
                self._session,
                store_id=store_id,
                product_id=product_id,
                quantity=-quantity,
                stock_after=stock_after,
                sale_id=sale_id,
                movement_id=movement_id,
                reason=movement_type,
                batch_id=batch_id,
                branch_id=branch_id,
            )
        elif new_batch is not None:
            await batch_ledger.add_batch(
                self._session,
                store_id=store_id,
                product_id=product_id,
                quantity=quantity,
                batch=new_batch,
                branch_id=branch_id,
            )
            await self._session.flush()
        elif movement_type == "sale_void" and sale_id is not None:
            await batch_ledger.restore_sale(
                self._session,
                store_id=store_id,
                product_id=product_id,
                sale_id=sale_id,
                quantity=quantity,
                movement_id=movement_id,
            )
        # Otro ingreso sin fecha: queda como stock sin lote.
