"""De dónde se lee el stock: siempre `product_stock` (plan de sucursales §8.1, Fase 6a).

`STOCK_READ_SOURCE` se borró en la 6a: producción leía `branch` desde la Fase 1b y la
conciliación llevaba semanas en 0. El stock de cada sucursal, también la Principal, sale
de su fila en `product_stock`; sin fila, el stock es 0 y el mínimo es el del producto
(`products.min_stock`, que el trigger de la 067 mantiene igual al de la Principal).
"""

from sqlalchemy import func, select
from sqlalchemy.sql.elements import ColumnElement

from src.infrastructure.database.branch_defaults import BranchScope
from src.infrastructure.database.models.branch_model import BranchModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.product_stock_model import ProductStockModel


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


def stock_column(scope: BranchScope | None = None) -> ColumnElement:
    """Stock del producto en la sucursal; sirve en SELECT, WHERE y ORDER BY.

    `scope` None (sin contexto: catálogo público, tareas) = la Principal. Sin fila en
    `product_stock`, 0.
    """
    branch_id = scope.branch_id if scope is not None else None
    value = _branch_value(ProductStockModel.quantity, branch_id) if branch_id else _primary_branch_value(ProductStockModel.quantity)
    return func.coalesce(value, 0)


def min_stock_column(scope: BranchScope | None = None) -> ColumnElement:
    branch_id = scope.branch_id if scope is not None else None
    value = _branch_value(ProductStockModel.min_stock, branch_id) if branch_id else _primary_branch_value(ProductStockModel.min_stock)
    return func.coalesce(value, ProductModel.min_stock)


def stock_version_column(branch_id=None) -> ColumnElement:
    """Versión del stock del producto en la sucursal (sin ella, la Principal); 0 sin fila.
    Sube con cada cambio del número."""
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
