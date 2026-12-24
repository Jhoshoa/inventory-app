"""De dónde se lee el stock (plan de sucursales §8.1, `STOCK_READ_SOURCE`).

- `legacy` (por defecto): `products.stock` y `products.min_stock`, como siempre.
- `branch`: `product_stock` de la sucursal. Sin fila, el stock es 0 y el mínimo es el del
  producto.

La variable solo elige para la **Principal**: el stock de otra sucursal vive solo en
`product_stock` y se lee de ahí siempre (Fase 3a). Así `legacy` sigue siendo la vuelta
atrás de la Principal sin esconder el stock de las demás.

Las dos fuentes tienen lo mismo mientras dure la escritura doble (trigger de la migración
057), así que cambiar la variable no cambia lo que se ve: sirve para probar la lectura
nueva en producción antes de que haya stock en otras sucursales, y para volver atrás con
`legacy` sin redesplegar (solo reiniciar el contenedor).

Solo cambia la **lectura** (pantallas, filtros, orden, catálogo, sincronización). Las
escrituras de la Principal siguen en `products.stock` y sus controles ("stock
insuficiente") también: el trigger copia en la misma sentencia. Las de otra sucursal van
a `product_stock` (`branch_stock.py`).
"""

from sqlalchemy import func, select
from sqlalchemy.sql.elements import ColumnElement

from src.config.settings import settings
from src.infrastructure.database.branch_defaults import BranchScope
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


def _uses_products(scope: BranchScope | None) -> bool:
    """`legacy` lee `products.stock` solo para la Principal (= ese número, escritura doble).
    Otra sucursal no está en `products`: siempre `product_stock` (Fase 3a)."""
    return not reads_branch_stock() and (scope is None or scope.is_primary)


def stock_column(scope: BranchScope | None = None) -> ColumnElement:
    """Stock del producto en la sucursal; sirve en SELECT, WHERE y ORDER BY.

    `scope` None (sin contexto: catálogo público, tareas) = la Principal. Sin fila en
    `product_stock`, 0.
    """
    if _uses_products(scope):
        return ProductModel.stock
    branch_id = scope.branch_id if scope is not None else None
    value = _branch_value(ProductStockModel.quantity, branch_id) if branch_id else _primary_branch_value(ProductStockModel.quantity)
    return func.coalesce(value, 0)


def min_stock_column(scope: BranchScope | None = None) -> ColumnElement:
    if _uses_products(scope):
        return ProductModel.min_stock
    branch_id = scope.branch_id if scope is not None else None
    value = _branch_value(ProductStockModel.min_stock, branch_id) if branch_id else _primary_branch_value(ProductStockModel.min_stock)
    return func.coalesce(value, ProductModel.min_stock)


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
