"""Migración 067 (Fase 6a) contra Postgres real: con datos de dos negocios, el stock que se
escribe en la Principal vuelve a products y lo que escribe el código anterior en products
sigue llegando a la Principal, sin bucle; otra sucursal no se copia; si los dos lados no
están iguales, aborta sin dejar nada; se puede repetir y bajar."""

import uuid
from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import PRODUCT_A, TEST_DATABASE_URL, _alembic, _plain, _with_database
from tests.integration.test_migration_057_product_stock import PRODUCT_B, _alembic_fails, _at_056_with_data, _row

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="trigger de Postgres")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m067"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _stock(conn, product_id):
    return tuple(await conn.fetchrow("SELECT stock, min_stock FROM products WHERE id = $1", product_id))


async def test_both_directions_without_a_loop_and_it_downgrades(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        _alembic(migration_db, "upgrade", "067")
        before = await _row(conn, PRODUCT_B)

        # Camino nuevo (6a): se escribe la Principal; products la sigue.
        await conn.execute(
            "UPDATE product_stock SET quantity = quantity - 2, version = version + 1 "
            "WHERE product_id = $1 AND branch_id = (SELECT id FROM branches WHERE store_id = product_stock.store_id AND is_primary)",
            PRODUCT_B,
        )
        assert await _stock(conn, PRODUCT_B) == (before["quantity"] - 2, before["min_stock"])
        assert (await _row(conn, PRODUCT_B))["version"] == before["version"] + 1  # sin subidas de más

        # Código anterior: escribe products; la Principal la sigue (trigger de la 057).
        await conn.execute("UPDATE products SET stock = 50, min_stock = 6 WHERE id = $1", PRODUCT_A)
        row = await _row(conn, PRODUCT_A)
        assert (row["quantity"], row["min_stock"]) == (50, 6)

        # Otra sucursal no toca products.
        store_a = await conn.fetchval("SELECT store_id FROM products WHERE id = $1", PRODUCT_A)
        other = uuid.uuid4()
        await conn.execute(
            "INSERT INTO branches (id, store_id, name, kind, is_primary, is_active, created_at, updated_at) "
            "VALUES ($1, $2, 'Centro', 'store', false, true, now(), now())",
            other, store_a,
        )
        await conn.execute(
            "INSERT INTO product_stock (product_id, branch_id, store_id, quantity, min_stock, version, updated_at) "
            "VALUES ($1, $2, $3, 99, 1, 1, now())",
            PRODUCT_A, other, store_a,
        )
        assert await _stock(conn, PRODUCT_A) == (50, 6)

        _alembic(migration_db, "upgrade", "067")  # se puede repetir
        _alembic(migration_db, "downgrade", "066")
        triggers = {r["tgname"] for r in await conn.fetch("SELECT tgname FROM pg_trigger WHERE NOT tgisinternal")}
        assert "trg_product_stock_mirror_back" not in triggers
        assert "trg_products_mirror_stock" in triggers  # el de la 057 sigue
        _alembic(migration_db, "upgrade", "067")
    finally:
        await conn.close()


async def test_it_aborts_when_the_primary_is_already_different(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        _alembic(migration_db, "upgrade", "066")
        await conn.execute("ALTER TABLE products DISABLE TRIGGER trg_products_mirror_stock")
        await conn.execute("UPDATE products SET stock = stock + 1 WHERE id = $1", PRODUCT_B)
        await conn.execute("ALTER TABLE products ENABLE TRIGGER trg_products_mirror_stock")

        error = _alembic_fails(migration_db, "upgrade", "067")

        assert "067" in error and "reconcile_stock" in error
        assert await conn.fetchval("SELECT version_num FROM alembic_version") == "066"
        assert not await conn.fetchval("SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_product_stock_mirror_back'")
    finally:
        await conn.close()
