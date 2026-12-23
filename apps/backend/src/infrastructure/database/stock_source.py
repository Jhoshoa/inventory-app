"""De dónde se lee el stock (plan de sucursales §8.1, `STOCK_READ_SOURCE`).

- `legacy` (por defecto): `products.stock` y `products.min_stock`, como siempre.
- `branch`: `product_stock` de la sucursal (hasta la Fase 3, la Principal). Sin fila, el
  stock es 0 y el mínimo es el del producto.

Las dos fuentes tienen lo mismo mientras dure la escritura doble (trigger de la migración
057), así que cambiar la variable no cambia lo que se ve: sirve para probar la lectura
nueva en producción antes de que haya stock en otras sucursales, y para volver atrás con
`legacy` sin redesplegar (solo reiniciar el contenedor).

Solo cambia la **lectura** (pantallas, filtros, orden, catálogo, sincronización). Las
escrituras siguen en `products.stock` y sus controles ("stock insuficiente") también:
el trigger copia en la misma sentencia, así que leen el mismo número.
"""

from sqlalchemy import func, select
from sqlalchemy.sql.elements import ColumnElement

from src.config.settings import settings
from src.infrastructure.database.models.branch_model import BranchModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.product_stock_model import ProductStockModel


def reads_branch_stock() -> bool:
    return settings.STOCK_READ_SOURCE == "branch"


def _primary_branch_value(column) -> ColumnElement:
    return (
        select(column)
        .join(BranchModel, BranchModel.id == ProductStockModel.branch_id)
        .where(ProductStockModel.product_id == ProductModel.id, BranchModel.is_primary.is_(True))
        .correlate(ProductModel)
        .scalar_subquery()
    )


def _branch_value(column, branch_id) -> ColumnElement:
    return (
        select(column)
        .where(ProductStockModel.product_id == ProductModel.id, ProductStockModel.branch_id == branch_id)
        .correlate(ProductModel)
        .scalar_subquery()
    )


def stock_column(branch_id=None) -> ColumnElement:
    """Stock del producto en la fuente elegida; sirve en SELECT, WHERE y ORDER BY.

    `branch_id` (Fase 1d, la sincronización): el de esa sucursal; sin ella, la Principal.
    En `legacy` siempre `products.stock` (= la Principal: es la vuelta atrás).
    """
    if reads_branch_stock():
        value = _branch_value(ProductStockModel.quantity, branch_id) if branch_id else _primary_branch_value(ProductStockModel.quantity)
        return func.coalesce(value, 0)
    return ProductModel.stock


def min_stock_column(branch_id=None) -> ColumnElement:
    if reads_branch_stock():
        value = _branch_value(ProductStockModel.min_stock, branch_id) if branch_id else _primary_branch_value(ProductStockModel.min_stock)
        return func.coalesce(value, ProductModel.min_stock)
    return ProductModel.min_stock


def stock_version_column(branch_id=None) -> ColumnElement:
    """Versión del stock del producto en la sucursal (sin ella, la Principal); 0 sin fila.
    Sube con cada cambio del número (trigger de la 057), en las dos fuentes."""
    value = _branch_value(ProductStockModel.version, branch_id) if branch_id else _primary_branch_value(ProductStockModel.version)
    return func.coalesce(value, 0)


def stock_changed_since(since, branch_id=None) -> ColumnElement:
    """El stock del producto en la sucursal cambió después de `since` (aunque el producto
    no). Lo usa la descarga: un cambio de stock que no tocó `products.updated_at` igual
    tiene que llegar al equipo."""
    query = select(ProductStockModel.product_id).where(
        ProductStockModel.product_id == ProductModel.id, ProductStockModel.updated_at > since
    )
    if branch_id:
        query = query.where(ProductStockModel.branch_id == branch_id)
    else:
        query = query.join(BranchModel, BranchModel.id == ProductStockModel.branch_id).where(BranchModel.is_primary.is_(True))
    return query.correlate(ProductModel).exists()
