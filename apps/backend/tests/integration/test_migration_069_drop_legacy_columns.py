"""Migración 069 (Fase 6c) contra Postgres real, con dos negocios:

- borra las columnas viejas y los 4 triggers, y deja la copia `legacy_*` completa y sin
  acceso público;
- aborta sin borrar nada si algo no cuadra;
- **se puede bajar**: con ventas y cambios de rol hechos después de borrar, el downgrade
  reconstruye las columnas con lo de hoy y vuelve a poner los triggers; y se puede volver a
  subir.
"""

import uuid
from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import (
    OWNER_A,
    OWNER_B,
    PRODUCT_A,
    STORE_A,
    STORE_B,
    TEST_DATABASE_URL,
    _alembic,
    _plain,
    _with_database,
)
from tests.integration.test_migration_057_product_stock import PRODUCT_B, _alembic_fails, _at_056_with_data

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="migración de Postgres")

OLD_TRIGGERS = {
    "trg_products_mirror_stock",
    "trg_product_stock_mirror_back",
    "trg_users_mirror_membership",
    "trg_memberships_mirror_back",
}


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m069"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _columns(conn, table) -> set[str]:
    rows = await conn.fetch("SELECT column_name FROM information_schema.columns WHERE table_name = $1", table)
    return {r["column_name"] for r in rows}


async def _triggers(conn) -> set[str]:
    return {r["tgname"] for r in await conn.fetch("SELECT tgname FROM pg_trigger WHERE NOT tgisinternal")}


async def _primary_qty(conn, product_id) -> int:
    return await conn.fetchval(
        "SELECT ps.quantity FROM product_stock ps JOIN branches b ON b.id = ps.branch_id AND b.is_primary "
        "WHERE ps.product_id = $1",
        product_id,
    )


async def _with_a_cashier(conn) -> uuid.UUID:
    cashier = uuid.uuid4()
    await conn.execute(
        "INSERT INTO users (id, email, store_id, role, is_active) VALUES ($1, 'caja@x.test', $2, 'cashier', true)",
        cashier, STORE_A,
    )
    return cashier


async def test_it_drops_keeps_a_copy_and_downgrades_with_todays_data(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        _alembic(migration_db, "upgrade", "068")
        cashier = await _with_a_cashier(conn)
        products = await conn.fetchval("SELECT COUNT(*) FROM products")
        users = await conn.fetchval("SELECT COUNT(*) FROM users")
        stock_b = await conn.fetchval("SELECT stock FROM products WHERE id = $1", PRODUCT_B)

        _alembic(migration_db, "upgrade", "069")

        assert not {"stock", "min_stock"} & await _columns(conn, "products")
        assert not {"store_id", "role"} & await _columns(conn, "users")
        assert "is_active" in await _columns(conn, "users")  # la cuenta
        assert not OLD_TRIGGERS & await _triggers(conn)
        for function in ("mirror_product_stock", "mirror_primary_stock_back", "mirror_membership", "mirror_membership_back"):
            assert not await conn.fetchval("SELECT COUNT(*) FROM pg_proc WHERE proname = $1", function)
        # La copia, completa y sin acceso público (RLS y sin permisos para anon/authenticated).
        assert await conn.fetchval("SELECT COUNT(*) FROM legacy_products_stock") == products
        assert await conn.fetchval("SELECT COUNT(*) FROM legacy_users_store") == users
        assert await conn.fetchval("SELECT stock FROM legacy_products_stock WHERE product_id = $1", PRODUCT_B) == stock_b
        assert await conn.fetchval("SELECT role FROM legacy_users_store WHERE user_id = $1", cashier) == "cashier"
        for table in ("legacy_products_stock", "legacy_users_store"):
            assert await conn.fetchval("SELECT relrowsecurity FROM pg_class WHERE relname = $1", table)

        # Vida después de borrar: se vende en la Principal y el cajero pasa a Encargado.
        await conn.execute(
            "UPDATE product_stock SET quantity = quantity - 1, version = version + 1 WHERE product_id = $1 "
            "AND branch_id = (SELECT id FROM branches WHERE store_id = product_stock.store_id AND is_primary)",
            PRODUCT_B,
        )
        await conn.execute("UPDATE memberships SET role = 'manager' WHERE user_id = $1", cashier)

        _alembic(migration_db, "downgrade", "068")

        # Las columnas vuelven con lo de hoy, y los 4 triggers también.
        assert await conn.fetchval("SELECT stock FROM products WHERE id = $1", PRODUCT_B) == stock_b - 1
        assert await conn.fetchval("SELECT stock FROM products WHERE id = $1", PRODUCT_A) == await _primary_qty(
            conn, PRODUCT_A
        )
        row = await conn.fetchrow("SELECT store_id, role, is_active FROM users WHERE id = $1", cashier)
        assert tuple(row) == (STORE_A, "manager", True)
        for owner, store in ((OWNER_A, STORE_A), (OWNER_B, STORE_B)):
            assert tuple(await conn.fetchrow("SELECT store_id, role FROM users WHERE id = $1", owner)) == (store, "owner")
        assert OLD_TRIGGERS <= await _triggers(conn)
        assert not await conn.fetchval(
            "SELECT COUNT(*) FROM pg_tables WHERE tablename IN ('legacy_products_stock', 'legacy_users_store')"
        )
        # Los triggers funcionan otra vez (el código anterior escribe products).
        await conn.execute("UPDATE products SET stock = 30 WHERE id = $1", PRODUCT_A)
        assert await _primary_qty(conn, PRODUCT_A) == 30

        _alembic(migration_db, "upgrade", "069")  # y se puede volver a subir
        assert not {"stock", "min_stock"} & await _columns(conn, "products")
    finally:
        await conn.close()


async def test_it_aborts_without_dropping_when_something_does_not_match(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        _alembic(migration_db, "upgrade", "068")
        await conn.execute("ALTER TABLE products DISABLE TRIGGER trg_products_mirror_stock")
        await conn.execute("UPDATE products SET stock = stock + 1 WHERE id = $1", PRODUCT_B)
        await conn.execute("ALTER TABLE products ENABLE TRIGGER trg_products_mirror_stock")

        error = _alembic_fails(migration_db, "upgrade", "069")

        assert "069" in error and "productos con otro stock o mínimo: 1" in error
        assert await conn.fetchval("SELECT version_num FROM alembic_version") == "068"
        assert {"stock", "min_stock"} <= await _columns(conn, "products")
        assert {"store_id", "role"} <= await _columns(conn, "users")
        assert OLD_TRIGGERS <= await _triggers(conn)
        assert not await conn.fetchval("SELECT COUNT(*) FROM pg_tables WHERE tablename LIKE 'legacy_%'")
    finally:
        await conn.close()
