from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.application.exceptions import StockConflictError
from src.domain.entities.product import Product
from src.domain.entities.product_batch import NewBatch
from src.domain.repositories.product_repository import IProductRepository
from src.infrastructure.database.models.product_batch_model import ProductBatchModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.sale_model import SaleItemModel, SaleModel
from src.infrastructure.database.models.stock_movement_model import StockMovementModel
from src.infrastructure.database.repositories import batch_ledger
from src.infrastructure.database.stock_source import min_stock_column, stock_column

# Ventana del orden "Mas pedidos" del catalogo publico.
POPULAR_WINDOW_DAYS = 90


class ProductRepository(IProductRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def save(self, product: Product) -> Product:
        model = await self._session.get(ProductModel, product.id)
        if model is None:
            model = ProductModel(id=product.id, store_id=product.store_id)
            self._session.add(model)
        model.name = product.name
        model.price = product.price
        model.stock = product.stock
        model.min_stock = product.min_stock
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
        return product

    @staticmethod
    def _select():
        """Productos con su stock de la fuente elegida (STOCK_READ_SOURCE, stock_source.py)."""
        return select(
            ProductModel,
            stock_column().label("current_stock"),
            min_stock_column().label("current_min_stock"),
        )

    def _entities(self, result) -> list[Product]:
        return [self._to_entity(model, stock, min_stock) for model, stock, min_stock in result.all()]

    def _entity_or_none(self, result) -> Product | None:
        row = result.one_or_none()
        return self._to_entity(*row) if row else None

    def _to_entity(self, model: ProductModel, stock: int | None = None, min_stock: int | None = None) -> Product:
        """Sin `stock`/`min_stock` usa los de `products` (después de escribirlos: son iguales
        a los de la Principal porque el trigger copia en la misma sentencia)."""
        return Product(
            id=model.id,
            store_id=model.store_id,
            name=model.name,
            price=model.price,
            stock=model.stock if stock is None else stock,
            min_stock=model.min_stock if min_stock is None else min_stock,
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
            self._select().where(
                ProductModel.store_id == store_id,
                ProductModel.id.in_(product_ids),
                ProductModel.deleted_at.is_(None),
            )
        )
        return self._entities(result)

    async def get_by_id(self, store_id: UUID, product_id: UUID) -> Product | None:
        result = await self._session.execute(
            self._select().where(
                ProductModel.store_id == store_id,
                ProductModel.id == product_id,
                ProductModel.deleted_at.is_(None),
            )
        )
        return self._entity_or_none(result)

    async def list_by_store(self, store_id: UUID) -> list[Product]:
        result = await self._session.execute(
            self._select().where(ProductModel.store_id == store_id, ProductModel.deleted_at.is_(None))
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
            pattern = f"%{q}%"
            filters.append(
                or_(
                    ProductModel.name.ilike(pattern),
                    ProductModel.sku.ilike(pattern),
                    ProductModel.qr_code.ilike(pattern),
                )
            )
        if category:
            filters.append(ProductModel.category == category)
        if category_id:
            filters.append(ProductModel.category_id == category_id)
        if stock == "available":
            filters.append(stock_column() > 0)
        elif stock == "low":
            filters.append(stock_column() <= min_stock_column())
        elif stock == "out":
            filters.append(stock_column() <= 0)
        elif stock == "expiring":
            # Vencidos o dentro del aviso, con unidades (mismo criterio que Inicio).
            filters.append(
                ProductModel.id.in_(
                    select(ProductBatchModel.product_id).where(
                        ProductBatchModel.store_id == store_id,
                        ProductBatchModel.quantity_remaining > 0,
                        ProductBatchModel.alert_on <= (today or date.today()),
                    )
                )
            )

        total_result = await self._session.execute(select(func.count()).select_from(ProductModel).where(*filters))
        total = int(total_result.scalar_one())

        sort_columns = {
            "name": ProductModel.name,
            "stock": stock_column(),
            "updated_at": ProductModel.updated_at,
            "price": ProductModel.price,
        }
        sort_column = sort_columns.get(sort, ProductModel.name)
        order_by = sort_column.desc() if direction == "desc" else sort_column.asc()

        result = await self._session.execute(
            self._select()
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
            filters.append(ProductModel.name.ilike(f"%{q}%"))
        if category_id:
            filters.append(ProductModel.category_id == category_id)
        if in_stock_only:
            filters.append(stock_column() > 0)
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

        query = self._select().where(*filters)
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
            filters.append(stock_column() > 0)
        result = await self._session.execute(self._select().where(*filters))
        by_id = {product.id: product for product in self._entities(result)}
        # En el orden que eligio el dueno, no en el de la base.
        return [by_id[pid] for pid in product_ids if pid in by_id]

    async def get_public_by_id(self, store_id: UUID, product_id: UUID) -> Product | None:
        result = await self._session.execute(
            self._select().where(
                ProductModel.store_id == store_id,
                ProductModel.id == product_id,
                ProductModel.deleted_at.is_(None),
                ProductModel.is_active.is_(True),
            )
        )
        return self._entity_or_none(result)

    async def get_by_qr_code(self, store_id: UUID, qr_code: str) -> Product | None:
        result = await self._session.execute(
            self._select().where(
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
            self._select()
            .where(
                ProductModel.store_id == store_id,
                ProductModel.deleted_at.is_(None),
                stock_column() <= min_stock_column(),
            )
            .order_by(stock_column().asc(), ProductModel.name.asc())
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
                stock_column() <= min_stock_column(),
            )
        )
        return int(result.scalar_one())

    async def count_out_of_stock(self, store_id: UUID) -> int:
        result = await self._session.execute(
            select(func.count()).select_from(ProductModel).where(
                ProductModel.store_id == store_id,
                ProductModel.deleted_at.is_(None),
                stock_column() <= 0,
            )
        )
        return int(result.scalar_one())

    async def list_for_export(self, store_id: UUID) -> list[Product]:
        result = await self._session.execute(
            self._select()
            .where(ProductModel.store_id == store_id, ProductModel.deleted_at.is_(None))
            .order_by(ProductModel.name.asc(), ProductModel.id.asc())
        )
        return self._entities(result)

    async def delete(self, store_id: UUID, product_id: UUID) -> None:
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
    ) -> None:
        for product_id, quantity, movement_type, reason, item_sale_id, item_device_id in items:
            await self.update_stock(
                store_id,
                product_id,
                quantity,
                movement_type=movement_type,
                reason=reason,
                sale_id=item_sale_id or sale_id,
                device_id=item_device_id or device_id,
            )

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
    ) -> Product:
        if batch_id is not None and quantity >= 0:
            raise ValueError("Solo se elige un lote al descontar stock")
        if new_batch is not None and quantity <= 0:
            raise ValueError("Un lote nuevo solo entra con un ingreso de stock")
        filters = [
            ProductModel.store_id == store_id,
            ProductModel.id == product_id,
            ProductModel.deleted_at.is_(None),
        ]
        if quantity < 0:
            filters.append(ProductModel.stock >= abs(quantity))

        result = await self._session.execute(
            update(ProductModel)
            .where(*filters)
            .values(
                stock=ProductModel.stock + quantity,
                version=ProductModel.version + 1,
                updated_at=datetime.now(UTC),
            )
            .returning(ProductModel)
        )
        model = result.scalar_one_or_none()
        if not model:
            existing = await self.get_by_id(store_id, product_id)
            if not existing:
                raise ValueError("Producto no encontrado")
            if quantity < 0:
                raise StockConflictError(
                    product_id=str(existing.id),
                    product_name=existing.name,
                    available_stock=existing.stock,
                    requested_quantity=abs(quantity),
                )
            raise ValueError("No se pudo actualizar stock")
        movement_id = uuid4()
        self._session.add(
            StockMovementModel(
                id=movement_id,
                store_id=store_id,
                product_id=product_id,
                sale_id=sale_id,
                movement_type=movement_type,
                quantity_delta=quantity,
                stock_after=model.stock,
                reason=reason,
                device_id=device_id,
            )
        )
        await self._session.flush()
        await self._apply_to_batches(
            store_id,
            product_id,
            quantity,
            stock_after=model.stock,
            movement_type=movement_type,
            movement_id=movement_id,
            sale_id=sale_id,
            batch_id=batch_id,
            new_batch=new_batch,
        )
        return self._to_entity(model)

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
    ) -> None:
        """Lleva los lotes junto con el stock (ver batch_ledger)."""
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
            )
        elif new_batch is not None:
            await batch_ledger.add_batch(
                self._session, store_id=store_id, product_id=product_id, quantity=quantity, batch=new_batch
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
