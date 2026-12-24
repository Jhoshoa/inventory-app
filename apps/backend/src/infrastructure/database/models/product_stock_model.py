"""Stock por sucursal (plan de sucursales §6.5 y §8.1).

Una fila por producto y sucursal: cuántas unidades hay ahí y su stock mínimo. Sin fila,
el stock en esa sucursal es 0.

**Escritura doble (Fase 1b):** el stock todavía se escribe en `products.stock` (el código
no cambia) y la base copia cada cambio a la fila de la **Principal**, con un trigger,
en la misma sentencia. Así ningún camino queda afuera: ventas, ajustes, sincronización,
CSV, SQL a mano y también el código anterior si hay que volver atrás. `products.stock`
sigue siendo igual al stock de la Principal hasta la Fase 6 (contraer).

Los mismos triggers se crean con `create_all` (tests, SQLite y Postgres) y con la
migración 057 (producción), para que los tests prueben lo mismo que corre en producción.
"""

from datetime import UTC, datetime

from sqlalchemy import (
    DDL,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    event,
)

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class ProductStockModel(Base):
    __tablename__ = "product_stock"

    product_id = Column(GUID(), ForeignKey("products.id", ondelete="CASCADE"), primary_key=True)
    branch_id = Column(GUID(), primary_key=True)
    store_id = Column(GUID(), nullable=False)
    quantity = Column(Integer, nullable=False, default=0, server_default="0")
    min_stock = Column(Integer, nullable=False, default=1, server_default="1")
    # Para la sincronización del stock dividida (Fase 1d).
    version = Column(Integer, nullable=False, default=1, server_default="1")
    updated_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))

    __table_args__ = (
        # La sucursal es del mismo negocio que la fila (§3.8).
        ForeignKeyConstraint(
            ["store_id", "branch_id"],
            ["branches.store_id", "branches.id"],
            name="fk_product_stock_branch",
        ),
        CheckConstraint("quantity >= 0", name="ck_product_stock_quantity"),
        CheckConstraint("min_stock >= 0", name="ck_product_stock_min_stock"),
        # Stock de una sucursal (listas, bajo stock): Fase 3.
        Index("ix_product_stock_branch", "branch_id"),
    )


# --- Escritura doble (057): products.stock / min_stock → fila de la Principal -------------
# Desde la 6a la app ya no escribe products.stock; queda para volver atrás (código anterior).

PG_MIRROR_FUNCTION_SQL = """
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

PG_MIRROR_TRIGGER = "trg_products_mirror_stock"
PG_MIRROR_TRIGGER_SQL = (
    f"CREATE TRIGGER {PG_MIRROR_TRIGGER} AFTER INSERT OR UPDATE OF stock, min_stock ON products "
    "FOR EACH ROW EXECUTE FUNCTION public.mirror_product_stock()"
)

# SQLite (tests): la misma regla, en dos triggers (no tiene funciones).
_SQLITE_UPSERT = """
    INSERT INTO product_stock (product_id, branch_id, store_id, quantity, min_stock, version, updated_at)
    SELECT NEW.id, b.id, NEW.store_id, COALESCE(NEW.stock, 0), COALESCE(NEW.min_stock, 1), 1, CURRENT_TIMESTAMP
    FROM branches b WHERE b.store_id = NEW.store_id AND b.is_primary
    ON CONFLICT (product_id, branch_id) DO UPDATE
        SET quantity = excluded.quantity,
            min_stock = excluded.min_stock,
            version = product_stock.version + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE product_stock.quantity IS NOT excluded.quantity
           OR product_stock.min_stock IS NOT excluded.min_stock;
"""
SQLITE_MIRROR_TRIGGERS_SQL = (
    f"CREATE TRIGGER trg_products_mirror_stock_insert AFTER INSERT ON products BEGIN {_SQLITE_UPSERT} END",
    "CREATE TRIGGER trg_products_mirror_stock_update AFTER UPDATE OF stock, min_stock ON products "
    "WHEN NEW.stock IS NOT OLD.stock OR NEW.min_stock IS NOT OLD.min_stock "
    f"BEGIN {_SQLITE_UPSERT} END",
)

event.listen(
    ProductStockModel.__table__,
    "after_create",
    DDL(PG_MIRROR_FUNCTION_SQL).execute_if(dialect="postgresql"),
)
event.listen(
    ProductStockModel.__table__,
    "after_create",
    DDL(PG_MIRROR_TRIGGER_SQL).execute_if(dialect="postgresql"),
)
for _sql in SQLITE_MIRROR_TRIGGERS_SQL:
    event.listen(ProductStockModel.__table__, "after_create", DDL(_sql).execute_if(dialect="sqlite"))


# --- Fase 6a: fila de la Principal → products.stock / min_stock (migración 067) ------------
# La app escribe solo product_stock; esto mantiene products al día para volver atrás y para
# la conciliación. Escribe solo si cambió y no corre desde otro trigger: sin bucle con el de
# arriba.

PG_MIRROR_BACK_FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION public.mirror_primary_stock_back() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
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
PG_MIRROR_BACK_TRIGGER = "trg_product_stock_mirror_back"
PG_MIRROR_BACK_TRIGGER_SQL = (
    f"CREATE TRIGGER {PG_MIRROR_BACK_TRIGGER} AFTER INSERT OR UPDATE OF quantity, min_stock ON product_stock "
    "FOR EACH ROW EXECUTE FUNCTION public.mirror_primary_stock_back()"
)

_SQLITE_BACK = """
    UPDATE products SET stock = NEW.quantity, min_stock = NEW.min_stock
    WHERE id = NEW.product_id AND (stock IS NOT NEW.quantity OR min_stock IS NOT NEW.min_stock);
"""
_SQLITE_IS_PRIMARY = "EXISTS (SELECT 1 FROM branches b WHERE b.id = NEW.branch_id AND b.is_primary)"
SQLITE_MIRROR_BACK_TRIGGERS_SQL = (
    f"CREATE TRIGGER trg_product_stock_mirror_back_insert AFTER INSERT ON product_stock "
    f"WHEN {_SQLITE_IS_PRIMARY} BEGIN {_SQLITE_BACK} END",
    "CREATE TRIGGER trg_product_stock_mirror_back_update AFTER UPDATE OF quantity, min_stock ON product_stock "
    f"WHEN (NEW.quantity IS NOT OLD.quantity OR NEW.min_stock IS NOT OLD.min_stock) AND {_SQLITE_IS_PRIMARY} "
    f"BEGIN {_SQLITE_BACK} END",
)

event.listen(ProductStockModel.__table__, "after_create", DDL(PG_MIRROR_BACK_FUNCTION_SQL).execute_if(dialect="postgresql"))
event.listen(ProductStockModel.__table__, "after_create", DDL(PG_MIRROR_BACK_TRIGGER_SQL).execute_if(dialect="postgresql"))
for _sql in SQLITE_MIRROR_BACK_TRIGGERS_SQL:
    event.listen(ProductStockModel.__table__, "after_create", DDL(_sql).execute_if(dialect="sqlite"))
