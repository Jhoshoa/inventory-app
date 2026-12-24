"""Fase 6a: el stock se escribe en product_stock y un trigger lo copia de vuelta a products

Plan de sucursales §14.13. Desde la 6a la app escribe el stock de la Principal solo en su
fila de `product_stock`. Este trigger copia esa fila **de vuelta** a `products.stock` y
`min_stock` en la misma sentencia, para que:

- el código anterior siga funcionando si se vuelve atrás (lee y escribe `products`);
- la conciliación diaria siga comparando los dos lados (debe dar 0).

El trigger de la 057 (de `products` a la Principal) **se queda**: los dos escriben solo si el
número cambió y este no corre cuando lo dispara otro trigger (`pg_trigger_depth()`), así que
no hay bucle. Ninguna tabla ni columna cambia: subir y bajar no toca datos.

Revision ID: 067
Revises: 066
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "067"
down_revision: str | None = "066"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Copia fija (una migración no importa los modelos: cambian con el tiempo).
FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION public.mirror_primary_stock_back() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    -- Vino del trigger de la 057 (alguien escribió products): ya están iguales.
    IF pg_trigger_depth() > 1 THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE'
       AND NEW.quantity IS NOT DISTINCT FROM OLD.quantity
       AND NEW.min_stock IS NOT DISTINCT FROM OLD.min_stock THEN
        RETURN NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM branches WHERE id = NEW.branch_id AND is_primary) THEN
        RETURN NULL;
    END IF;
    UPDATE products SET stock = NEW.quantity, min_stock = NEW.min_stock
    WHERE id = NEW.product_id
      AND (stock IS DISTINCT FROM NEW.quantity OR min_stock IS DISTINCT FROM NEW.min_stock);
    RETURN NULL;
END
$$;
"""
TRIGGER = "trg_product_stock_mirror_back"


def _count(bind, sql: str) -> int:
    return int(bind.execute(sa.text(sql)).scalar() or 0)


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return  # SQLite (tests): los triggers los crea create_all (product_stock_model.py).
    bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    bind.execute(sa.text(FUNCTION_SQL))
    bind.execute(sa.text("REVOKE ALL ON FUNCTION public.mirror_primary_stock_back() FROM PUBLIC"))
    for role in ("anon", "authenticated"):
        if _count(bind, f"SELECT COUNT(*) FROM pg_roles WHERE rolname = '{role}'"):
            bind.execute(sa.text(f'REVOKE ALL ON FUNCTION public.mirror_primary_stock_back() FROM "{role}"'))
    bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {TRIGGER} ON product_stock"))
    bind.execute(
        sa.text(
            f"CREATE TRIGGER {TRIGGER} AFTER INSERT OR UPDATE OF quantity, min_stock ON product_stock "
            "FOR EACH ROW EXECUTE FUNCTION public.mirror_primary_stock_back()"
        )
    )
    # Antes de dejar escribir por el camino nuevo, los dos lados tienen que estar iguales
    # (si no, el primer cambio copiaría un número que no es el de products).
    different = _count(
        bind,
        "SELECT COUNT(*) FROM products p JOIN branches b ON b.store_id = p.store_id AND b.is_primary "
        "LEFT JOIN product_stock ps ON ps.product_id = p.id AND ps.branch_id = b.id "
        "WHERE ps.product_id IS NULL OR ps.quantity <> COALESCE(p.stock, 0) OR ps.min_stock <> COALESCE(p.min_stock, 1)",
    )
    if different:
        raise RuntimeError(
            f"067: {different} productos con la Principal distinta de products (correr reconcile_stock); no se aplica nada"
        )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {TRIGGER} ON product_stock"))
    bind.execute(sa.text("DROP FUNCTION IF EXISTS public.mirror_primary_stock_back()"))
