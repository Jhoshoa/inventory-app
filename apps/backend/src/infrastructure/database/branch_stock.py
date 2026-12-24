"""Stock de una sucursal que no es la Principal (plan de sucursales §6.5, Fase 3a).

La Principal se sigue escribiendo en `products.stock` (escritura doble: el trigger de la
057 lo copia a su fila de `product_stock` en la misma sentencia), así que su camino no
cambia y `legacy` sigue siendo la vuelta atrás.

Las demás sucursales no están en `products`: su stock se escribe **solo** en su fila de
`product_stock`. Reglas:

- **Cambios (+/−), nunca "fijar" un número**: `UPDATE ... SET quantity = quantity + d`
  con la condición `quantity >= -d` en la misma sentencia. Sin fila, el stock es 0: la
  fila se crea recién cuando entra stock (§6.5 v2).
- El `UPDATE` bloquea la fila de esa sucursal hasta el fin de la transacción: dos ventas
  del mismo producto en la misma sucursal quedan en fila (igual que el `UPDATE` de
  `products` en la Principal), y sus lotes no se pisan. Sucursales distintas no se
  bloquean entre sí.
- `version` sube con cada cambio (la usa la sincronización, igual que el trigger).
- `products.version` no cambia: el catálogo no cambió (Fase 1d separa las versiones).
"""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from src.application.exceptions import NotFoundError
from src.infrastructure.database.branch_defaults import BranchScope, request_branch
from src.infrastructure.database.models.branch_model import BranchModel
from src.infrastructure.database.models.product_stock_model import ProductStockModel


class BranchStockShortage(Exception):
    """No alcanza el stock de la sucursal. `available` = lo que hay."""

    def __init__(self, available: int):
        super().__init__(f"Stock insuficiente: {available}")
        self.available = available


async def write_branch(session: AsyncSession, store_id: UUID, branch_id: UUID | None = None) -> BranchScope:
    """Dónde se escribe un cambio de stock del negocio.

    1. `branch_id` explícito (p. ej. la sucursal de la venta que se anula): tiene que ser
       de ese negocio (activa o no: anular una venta vieja de una sucursal cerrada
       devuelve el stock a esa sucursal).
    2. La sucursal de la petición.
    3. Sin ninguna, la Principal (§9: "una petición sin sucursal usa la Principal").
    """
    if branch_id is not None:
        scope = request_branch(session, store_id)
        if scope is not None and scope.branch_id == branch_id:
            return scope
        row = (
            await session.execute(
                select(BranchModel.is_primary).where(BranchModel.id == branch_id, BranchModel.store_id == store_id)
            )
        ).first()
        if row is None:
            raise NotFoundError("Sucursal no encontrada")
        return BranchScope(branch_id, bool(row[0]))
    scope = request_branch(session, store_id)
    if scope is not None:
        return scope
    primary = await session.scalar(
        select(BranchModel.id).where(BranchModel.store_id == store_id, BranchModel.is_primary.is_(True))
    )
    # Sin Principal (solo código anterior a la 056): products.stock, como siempre.
    return BranchScope(primary, True)


def _insert(session: AsyncSession) -> Any:
    return pg_insert if session.sync_session.get_bind().dialect.name == "postgresql" else sqlite_insert


async def _ensure_row(session: AsyncSession, *, store_id: UUID, product_id: UUID, branch_id: UUID, min_stock: int) -> None:
    """Crea la fila en 0 si no existe (dos peticiones a la vez: la segunda no hace nada)."""
    insert = _insert(session)
    await session.execute(
        insert(ProductStockModel)
        .values(
            product_id=product_id,
            branch_id=branch_id,
            store_id=store_id,
            quantity=0,
            min_stock=min_stock,
            version=1,
            updated_at=datetime.now(UTC),
        )
        .on_conflict_do_nothing(index_elements=["product_id", "branch_id"])
    )


async def change_stock(
    session: AsyncSession,
    *,
    store_id: UUID,
    product_id: UUID,
    branch_id: UUID,
    delta: int,
    min_stock: int,
) -> tuple[int, int]:
    """Suma `delta` al stock de la sucursal. Devuelve (stock después, stock mínimo).
    `BranchStockShortage` si no alcanza; no cambia nada."""
    if delta > 0:
        await _ensure_row(session, store_id=store_id, product_id=product_id, branch_id=branch_id, min_stock=min_stock)
    filters = [ProductStockModel.product_id == product_id, ProductStockModel.branch_id == branch_id]
    if delta < 0:
        filters.append(ProductStockModel.quantity >= -delta)
    row = (
        await session.execute(
            update(ProductStockModel)
            .where(*filters)
            .values(
                quantity=ProductStockModel.quantity + delta,
                version=ProductStockModel.version + 1,
                updated_at=datetime.now(UTC),
            )
            .returning(ProductStockModel.quantity, ProductStockModel.min_stock)
            .execution_options(synchronize_session=False)
        )
    ).first()
    if row is None:
        raise BranchStockShortage(await branch_quantity(session, product_id=product_id, branch_id=branch_id))
    return int(row[0]), int(row[1])


async def lock_rows(session: AsyncSession, *, product_ids: list[UUID], branch_id: UUID) -> None:
    """Bloquea en orden de producto las filas que existen (sin fila, el stock es 0: no hay
    nada que bloquear hasta que entre stock)."""
    await session.execute(
        select(ProductStockModel.product_id)
        .where(ProductStockModel.branch_id == branch_id, ProductStockModel.product_id.in_(product_ids))
        .order_by(ProductStockModel.product_id)
        .with_for_update()
    )


async def branch_quantity(session: AsyncSession, *, product_id: UUID, branch_id: UUID) -> int:
    value = await session.scalar(
        select(ProductStockModel.quantity).where(
            ProductStockModel.product_id == product_id, ProductStockModel.branch_id == branch_id
        )
    )
    return int(value or 0)


async def set_min_stock(
    session: AsyncSession, *, store_id: UUID, product_id: UUID, branch_id: UUID, min_stock: int
) -> None:
    """El stock mínimo de la sucursal (cada local avisa con su propio mínimo)."""
    await _ensure_row(session, store_id=store_id, product_id=product_id, branch_id=branch_id, min_stock=min_stock)
    await session.execute(
        update(ProductStockModel)
        .where(
            ProductStockModel.product_id == product_id,
            ProductStockModel.branch_id == branch_id,
            ProductStockModel.min_stock != min_stock,
        )
        .values(min_stock=min_stock, version=ProductStockModel.version + 1, updated_at=datetime.now(UTC))
        .execution_options(synchronize_session=False)
    )
