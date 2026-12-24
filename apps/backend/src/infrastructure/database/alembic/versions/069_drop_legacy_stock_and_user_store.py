"""Fase 6c: borrar products.stock/min_stock, users.store_id/role y los 4 triggers de copia

Plan de sucursales §14.13. Desde la 6a el stock vive solo en `product_stock` y desde la 6b
las personas solo en `memberships`; los triggers 057/058/067/068 copiaban de ida y vuelta
para poder volver atrás. Esta migración los quita junto con las columnas viejas.

Precauciones (todas en la misma transacción: o queda todo o no queda nada):

1. **Bloquea las escrituras** de las 4 tablas mientras corre (las lecturas siguen).
2. **Se revisa sola** y aborta sin tocar nada si algo no cuadra: producto sin fila de la
   Principal o con otro stock/mínimo; persona sin membresía en su negocio, con otro rol o
   estado (si está en uno solo) o con otro negocio de siempre. Es lo mismo que revisan
   `reconcile_stock` y `reconcile_memberships`.
3. **Guarda una copia** de lo que borra en `legacy_products_stock` y `legacy_users_store`
   (sin acceso para anon/authenticated) y verifica que tenga todas las filas.
4. **Se puede bajar:** el downgrade vuelve a crear las columnas, las llena desde
   `product_stock` (la Principal) y `memberships` (la más antigua = el negocio de siempre),
   vuelve a poner los 4 triggers y corre las revisiones de la 067 y la 068: si lo
   reconstruido no cuadra, el downgrade también aborta.

Revision ID: 069
Revises: 068
Create Date: 2026-12-24
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path

import sqlalchemy as sa
from alembic import op

revision: str = "069"
down_revision: str | None = "068"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = "products, product_stock, users, memberships"
_PRIMARY = "JOIN branches b ON b.store_id = p.store_id AND b.is_primary"
_HOME = (
    "(SELECT m.{col} FROM memberships m WHERE m.user_id = u.id ORDER BY m.created_at, m.store_id LIMIT 1)"
)
_ROLE = "CASE WHEN u.role IN ('owner', 'manager', 'cashier') THEN u.role ELSE 'cashier' END"

# Lo mismo que reconcile_stock / reconcile_memberships, con las columnas que se borran.
CHECKS = {
    "productos sin fila de la Principal": (
        f"SELECT COUNT(*) FROM products p {_PRIMARY} WHERE NOT EXISTS "
        "(SELECT 1 FROM product_stock ps WHERE ps.product_id = p.id AND ps.branch_id = b.id)"
    ),
    "productos con otro stock o mínimo": (
        f"SELECT COUNT(*) FROM products p {_PRIMARY} "
        "JOIN product_stock ps ON ps.product_id = p.id AND ps.branch_id = b.id "
        "WHERE ps.quantity <> COALESCE(p.stock, 0) OR ps.min_stock <> COALESCE(p.min_stock, 1)"
    ),
    "productos de un negocio sin Principal": (
        "SELECT COUNT(*) FROM products p WHERE NOT EXISTS "
        "(SELECT 1 FROM branches b WHERE b.store_id = p.store_id AND b.is_primary)"
    ),
    "personas sin membresía en su negocio": (
        "SELECT COUNT(*) FROM users u WHERE u.store_id IS NOT NULL AND NOT EXISTS "
        "(SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.store_id = u.store_id)"
    ),
    "personas con otro rol o estado": (
        "SELECT COUNT(*) FROM users u JOIN memberships m ON m.user_id = u.id AND m.store_id = u.store_id "
        f"WHERE (m.role <> {_ROLE} OR m.is_active <> COALESCE(u.is_active, true)) "
        "AND (SELECT COUNT(*) FROM memberships o WHERE o.user_id = u.id) = 1"
    ),
    "personas con otro negocio de siempre": (
        f"SELECT COUNT(*) FROM users u WHERE u.store_id IS NOT NULL AND u.store_id <> {_HOME.format(col='store_id')}"
    ),
}

TRIGGERS = (
    ("trg_products_mirror_stock", "products", "mirror_product_stock"),
    ("trg_product_stock_mirror_back", "product_stock", "mirror_primary_stock_back"),
    ("trg_users_mirror_membership", "users", "mirror_membership"),
    ("trg_memberships_mirror_back", "memberships", "mirror_membership_back"),
)
LEGACY_TABLES = ("legacy_products_stock", "legacy_users_store")


def _count(bind, sql: str) -> int:
    return int(bind.execute(sa.text(sql)).scalar() or 0)


def _migration(file_name: str):
    """Las migraciones anteriores, tal como quedaron (sus SQL son copias fijas)."""
    path = Path(__file__).with_name(file_name)
    spec = importlib.util.spec_from_file_location(f"_migration_{path.stem}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _no_public_access(bind, table: str) -> None:
    bind.execute(sa.text(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY"))
    bind.execute(sa.text(f"REVOKE ALL ON TABLE {table} FROM PUBLIC"))
    for role in ("anon", "authenticated"):
        if _count(bind, f"SELECT COUNT(*) FROM pg_roles WHERE rolname = '{role}'"):
            bind.execute(sa.text(f'REVOKE ALL ON TABLE {table} FROM "{role}"'))


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return  # SQLite (tests): las tablas salen de los modelos, ya sin estas columnas.
    bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    bind.execute(sa.text(f"LOCK TABLE {TABLES} IN EXCLUSIVE MODE"))

    found = {name: _count(bind, sql) for name, sql in CHECKS.items()}
    if any(found.values()):
        detail = ", ".join(f"{name}: {count}" for name, count in found.items() if count)
        raise RuntimeError(
            f"069: no cuadra ({detail}); correr reconcile_stock y reconcile_memberships; no se borró nada"
        )

    for table in LEGACY_TABLES:
        if _count(bind, f"SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public' AND tablename = '{table}'"):
            raise RuntimeError(f"069: ya existe {table} (de una corrida anterior); revisarla y borrarla a mano")
    bind.execute(
        sa.text(
            "CREATE TABLE legacy_products_stock AS "
            "SELECT id AS product_id, store_id, stock, min_stock, now() AS archived_at FROM products"
        )
    )
    bind.execute(
        sa.text(
            "CREATE TABLE legacy_users_store AS "
            "SELECT id AS user_id, store_id, role, is_active, now() AS archived_at FROM users"
        )
    )
    for table in LEGACY_TABLES:
        _no_public_access(bind, table)
    if _count(bind, "SELECT COUNT(*) FROM legacy_products_stock") != _count(bind, "SELECT COUNT(*) FROM products"):
        raise RuntimeError("069: la copia de products quedó incompleta; no se borró nada")
    if _count(bind, "SELECT COUNT(*) FROM legacy_users_store") != _count(bind, "SELECT COUNT(*) FROM users"):
        raise RuntimeError("069: la copia de users quedó incompleta; no se borró nada")

    for trigger, table, function in TRIGGERS:
        bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {trigger} ON {table}"))
        bind.execute(sa.text(f"DROP FUNCTION IF EXISTS public.{function}()"))
    for index in ("ix_products_store_stock", "ix_users_store_id", "ix_users_store_role"):
        bind.execute(sa.text(f"DROP INDEX IF EXISTS {index}"))
    # Sin CASCADE: si algo más dependiera de estas columnas, falla y no se borra nada.
    bind.execute(sa.text("ALTER TABLE products DROP COLUMN stock, DROP COLUMN min_stock"))
    bind.execute(sa.text("ALTER TABLE users DROP COLUMN store_id, DROP COLUMN role"))


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    bind.execute(sa.text(f"LOCK TABLE {TABLES} IN EXCLUSIVE MODE"))

    bind.execute(sa.text("ALTER TABLE products ADD COLUMN stock integer, ADD COLUMN min_stock integer"))
    bind.execute(
        sa.text(
            "UPDATE products p SET stock = ps.quantity, min_stock = ps.min_stock "
            "FROM product_stock ps JOIN branches b ON b.id = ps.branch_id AND b.is_primary "
            "WHERE ps.product_id = p.id"
        )
    )
    bind.execute(sa.text("UPDATE products SET stock = COALESCE(stock, 0), min_stock = COALESCE(min_stock, 1)"))

    bind.execute(
        sa.text(
            "ALTER TABLE users ADD COLUMN store_id uuid REFERENCES stores(id), ADD COLUMN role varchar(20)"
        )
    )
    # El negocio de siempre (la membresía más antigua). El estado solo para quien está en
    # un negocio (la regla de la 058/068); los demás quedan como estaban. Sin membresías
    # (personal de la plataforma), lo que había al borrar.
    legacy = _count(bind, "SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public' AND tablename = 'legacy_users_store'")
    fallback_store = "(SELECT l.store_id FROM legacy_users_store l WHERE l.user_id = u.id)" if legacy else "NULL"
    fallback_role = "(SELECT l.role FROM legacy_users_store l WHERE l.user_id = u.id)" if legacy else "NULL"
    bind.execute(
        sa.text(
            f"UPDATE users u SET store_id = COALESCE({_HOME.format(col='store_id')}, {fallback_store}), "
            f"role = COALESCE({_HOME.format(col='role')}, {fallback_role}, 'cashier')"
        )
    )
    bind.execute(
        sa.text(
            f"UPDATE users u SET is_active = {_HOME.format(col='is_active')} "
            "WHERE (SELECT COUNT(*) FROM memberships m WHERE m.user_id = u.id) = 1"
        )
    )
    bind.execute(sa.text("CREATE INDEX ix_products_store_stock ON products (store_id, stock)"))
    bind.execute(sa.text("CREATE INDEX ix_users_store_id ON users (store_id)"))
    bind.execute(sa.text("CREATE INDEX ix_users_store_role ON users (store_id, role)"))

    # Los 4 triggers como los dejaron sus migraciones. La 067 y la 068 vuelven a revisar
    # que los dos lados estén iguales: si lo reconstruido no cuadra, esto aborta.
    _migration("057_product_stock.py")._install_trigger(bind)
    _migration("058_memberships.py")._install_trigger(bind)
    _migration("067_primary_stock_mirror_back.py").upgrade()
    _migration("068_membership_mirror_back.py").upgrade()

    for table in LEGACY_TABLES:
        bind.execute(sa.text(f"DROP TABLE IF EXISTS {table}"))
