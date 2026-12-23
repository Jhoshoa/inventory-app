"""Stock por sucursal: tabla product_stock con escritura doble (plan de sucursales §8.1)

- product_stock: cantidad y stock mínimo de cada producto en cada sucursal. PK
  (product_id, branch_id), quantity >= 0, clave foránea compuesta a la sucursal del mismo
  negocio. Se copia products.stock y min_stock a la Principal de cada negocio (todos los
  productos, también los borrados: si se restauran, su stock ya está).
- Escritura doble con un trigger (solo Postgres): cada cambio de products.stock o
  min_stock se copia a la fila de la Principal en la misma sentencia. El código no cambia
  de dónde escribe; el anterior (si se vuelve atrás) también queda cubierto.

Seguridad: una sola transacción, se puede correr dos veces y se verifica a sí misma al
final (mismas filas, mismos totales por negocio); si algo no cuadra, aborta y no queda
nada. No cambia ni borra datos existentes: solo agrega.

Revision ID: 057
Revises: 056
Create Date: 2026-12-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "057"
down_revision: str | None = "056"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Copia fija (una migración no importa los modelos: cambian con el tiempo).
MIRROR_FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION public.mirror_product_stock() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    primary_id uuid;
BEGIN
    IF TG_OP = 'UPDATE'
       AND NEW.stock IS NOT DISTINCT FROM OLD.stock
       AND NEW.min_stock IS NOT DISTINCT FROM OLD.min_stock THEN
        RETURN NULL;
    END IF;
    SELECT id INTO primary_id FROM branches WHERE store_id = NEW.store_id AND is_primary;
    IF primary_id IS NULL THEN
        -- Imposible desde la 056 (todo negocio tiene Principal); la conciliación lo avisa.
        RETURN NULL;
    END IF;
    INSERT INTO product_stock (product_id, branch_id, store_id, quantity, min_stock, version, updated_at)
    VALUES (NEW.id, primary_id, NEW.store_id, COALESCE(NEW.stock, 0), COALESCE(NEW.min_stock, 1), 1, now())
    ON CONFLICT (product_id, branch_id) DO UPDATE
        SET quantity = EXCLUDED.quantity,
            min_stock = EXCLUDED.min_stock,
            version = product_stock.version + 1,
            updated_at = now()
        WHERE product_stock.quantity IS DISTINCT FROM EXCLUDED.quantity
           OR product_stock.min_stock IS DISTINCT FROM EXCLUDED.min_stock;
    RETURN NULL;
END
$$;
"""
TRIGGER = "trg_products_mirror_stock"

COPY_SQL = """
INSERT INTO product_stock (product_id, branch_id, store_id, quantity, min_stock, version, updated_at)
SELECT p.id, b.id, p.store_id, COALESCE(p.stock, 0), COALESCE(p.min_stock, 1), 1, CURRENT_TIMESTAMP
FROM products p
JOIN branches b ON b.store_id = p.store_id AND b.is_primary
WHERE NOT EXISTS (
    SELECT 1 FROM product_stock ps WHERE ps.product_id = p.id AND ps.branch_id = b.id
)
"""


def _count(bind, sql: str) -> int:
    return int(bind.execute(sa.text(sql)).scalar() or 0)


def _check_before(bind) -> None:
    # quantity >= 0 abortaría la copia con un error poco claro: mejor decir qué pasa.
    negative = _count(bind, "SELECT COUNT(*) FROM products WHERE stock < 0 OR min_stock < 0")
    if negative:
        raise RuntimeError(f"057: {negative} productos con stock o stock mínimo negativo; no se aplica nada")


def _create_table(bind) -> None:
    if inspect(bind).has_table("product_stock"):
        return
    op.create_table(
        "product_stock",
        sa.Column("product_id", UUID(as_uuid=True), sa.ForeignKey("products.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("branch_id", UUID(as_uuid=True), primary_key=True),
        sa.Column("store_id", UUID(as_uuid=True), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("min_stock", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(
            ["store_id", "branch_id"], ["branches.store_id", "branches.id"], name="fk_product_stock_branch"
        ),
        sa.CheckConstraint("quantity >= 0", name="ck_product_stock_quantity"),
        sa.CheckConstraint("min_stock >= 0", name="ck_product_stock_min_stock"),
    )
    op.create_index("ix_product_stock_branch", "product_stock", ["branch_id"])


def _install_trigger(bind) -> None:
    bind.execute(sa.text(MIRROR_FUNCTION_SQL))
    bind.execute(sa.text("REVOKE ALL ON FUNCTION public.mirror_product_stock() FROM PUBLIC"))
    for role in ("anon", "authenticated"):
        if _count(bind, f"SELECT COUNT(*) FROM pg_roles WHERE rolname = '{role}'"):
            bind.execute(sa.text(f'REVOKE ALL ON FUNCTION public.mirror_product_stock() FROM "{role}"'))
    bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {TRIGGER} ON products"))
    bind.execute(
        sa.text(
            f"CREATE TRIGGER {TRIGGER} AFTER INSERT OR UPDATE OF stock, min_stock ON products "
            "FOR EACH ROW EXECUTE FUNCTION public.mirror_product_stock()"
        )
    )


def _verify(bind, products_before: int) -> None:
    problems: list[str] = []
    products_after = _count(bind, "SELECT COUNT(*) FROM products")
    if products_after != products_before:
        problems.append(f"products: {products_before} filas antes y {products_after} después")
    missing = _count(
        bind,
        "SELECT COUNT(*) FROM products p JOIN branches b ON b.store_id = p.store_id AND b.is_primary "
        "LEFT JOIN product_stock ps ON ps.product_id = p.id AND ps.branch_id = b.id WHERE ps.product_id IS NULL",
    )
    if missing:
        problems.append(f"{missing} productos sin su fila en la Principal")
    different = _count(
        bind,
        "SELECT COUNT(*) FROM products p JOIN branches b ON b.store_id = p.store_id AND b.is_primary "
        "JOIN product_stock ps ON ps.product_id = p.id AND ps.branch_id = b.id "
        "WHERE ps.quantity <> COALESCE(p.stock, 0) OR ps.min_stock <> COALESCE(p.min_stock, 1)",
    )
    if different:
        problems.append(f"{different} productos con stock distinto en la Principal")
    totals = _count(
        bind,
        "SELECT COUNT(*) FROM (SELECT p.store_id, SUM(COALESCE(p.stock, 0)) AS total FROM products p "
        "GROUP BY p.store_id) a LEFT JOIN (SELECT store_id, SUM(quantity) AS total FROM product_stock "
        "GROUP BY store_id) b ON b.store_id = a.store_id WHERE COALESCE(b.total, 0) <> a.total",
    )
    if totals:
        problems.append(f"{totals} negocios con un total de stock distinto")
    crossed = _count(
        bind,
        "SELECT COUNT(*) FROM product_stock ps JOIN products p ON p.id = ps.product_id WHERE p.store_id <> ps.store_id",
    )
    if crossed:
        problems.append(f"{crossed} filas con el producto de otro negocio")
    if problems:
        raise RuntimeError("057: la verificación falló, no se aplica nada: " + "; ".join(problems))


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    if is_pg:
        # Si otra transacción tiene la tabla tomada (p. ej. un backup), fallar en 15 s y
        # reintentar al reiniciar, en vez de dejar en fila a todas las consultas detrás.
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
        # Ninguna venta cambia el stock entre la copia y el trigger.
        bind.execute(sa.text("LOCK TABLE products IN SHARE ROW EXCLUSIVE MODE"))

    _check_before(bind)
    products_before = _count(bind, "SELECT COUNT(*) FROM products")
    _create_table(bind)
    if is_pg:
        _install_trigger(bind)
    bind.execute(sa.text(COPY_SQL))
    _verify(bind, products_before)


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {TRIGGER} ON products"))
        bind.execute(sa.text("DROP FUNCTION IF EXISTS public.mirror_product_stock()"))
    # products.stock sigue al día (escritura doble): bajar no pierde nada mientras haya
    # una sola sucursal. Con stock en otras sucursales, sí: se niega.
    other = 0
    if inspect(bind).has_table("product_stock"):
        other = _count(
            bind,
            "SELECT COUNT(*) FROM product_stock ps JOIN branches b ON b.id = ps.branch_id "
            "WHERE NOT b.is_primary AND ps.quantity > 0",
        )
    if other:
        raise RuntimeError("057: no se puede bajar: hay stock en sucursales que no son la Principal")
    if inspect(bind).has_table("product_stock"):
        op.drop_index("ix_product_stock_branch", table_name="product_stock")
        op.drop_table("product_stock")
