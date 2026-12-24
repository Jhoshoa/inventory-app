"""Migración 061 (transferencias) contra Postgres real: crea las tablas vacías, no acepta
una sucursal de otro negocio ni la misma sucursal de origen y destino, un número repetido,
un estado o una cantidad inválidos; borra los productos con su transferencia; se puede
repetir y bajar."""

import uuid
from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import (
    STORE_A,
    STORE_B,
    TEST_DATABASE_URL,
    _alembic,
    _plain,
    _seed_two_stores,
    _with_database,
)

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="migración contra Postgres")

TABLES = ("stock_transfers", "stock_transfer_items", "stock_transfer_item_batches")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m061"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _transfer(conn, store_id, from_branch, to_branch, number, status="draft") -> uuid.UUID:
    transfer_id = uuid.uuid4()
    await conn.execute(
        "INSERT INTO stock_transfers (id, store_id, number, from_branch_id, to_branch_id, status, created_at, updated_at) "
        "VALUES ($1, $2, $3, $4, $5, $6, now(), now())",
        transfer_id, store_id, number, from_branch, to_branch, status,
    )
    return transfer_id


async def test_creates_the_tables_with_their_rules_and_downgrades(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "055")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        await _seed_two_stores(conn)
        _alembic(migration_db, "upgrade", "061")
        for table in TABLES:
            assert await conn.fetchval(f"SELECT COUNT(*) FROM {table}") == 0

        principal = await conn.fetchval("SELECT id FROM branches WHERE store_id = $1 AND is_primary", STORE_A)
        other_store = await conn.fetchval("SELECT id FROM branches WHERE store_id = $1", STORE_B)
        centro = uuid.uuid4()
        await conn.execute(
            "INSERT INTO branches (id, store_id, name, kind, is_primary, is_active, created_at, updated_at) "
            "VALUES ($1, $2, 'Centro', 'store', false, true, now(), now())",
            centro, STORE_A,
        )
        transfer = await _transfer(conn, STORE_A, principal, centro, 1)

        with pytest.raises(asyncpg.ForeignKeyViolationError):
            await _transfer(conn, STORE_A, principal, other_store, 2)
        with pytest.raises(asyncpg.CheckViolationError):
            await _transfer(conn, STORE_A, principal, principal, 3)
        with pytest.raises(asyncpg.UniqueViolationError):
            await _transfer(conn, STORE_A, principal, centro, 1)
        with pytest.raises(asyncpg.CheckViolationError):
            await _transfer(conn, STORE_A, principal, centro, 4, status="lost")

        product = await conn.fetchval("SELECT id FROM products WHERE store_id = $1 LIMIT 1", STORE_A)
        if product is None:
            product = uuid.uuid4()
            await conn.execute(
                "INSERT INTO products (id, store_id, name, price, stock, min_stock, unit, is_active, version, created_at, updated_at) "
                "VALUES ($1, $2, 'Pan', 1, 0, 1, 'unidad', true, 1, now(), now())",
                product, STORE_A,
            )
        insert_item = (
            "INSERT INTO stock_transfer_items (id, transfer_id, store_id, product_id, quantity, quantity_received) "
            "VALUES ($1, $2, $3, $4, $5, $6)"
        )
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute(insert_item, uuid.uuid4(), transfer, STORE_A, product, 0, None)
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute(insert_item, uuid.uuid4(), transfer, STORE_A, product, 2, 3)
        await conn.execute(insert_item, uuid.uuid4(), transfer, STORE_A, product, 2, None)
        await conn.execute("DELETE FROM stock_transfers WHERE id = $1", transfer)
        assert await conn.fetchval("SELECT COUNT(*) FROM stock_transfer_items") == 0

        _alembic(migration_db, "stamp", "060")
        _alembic(migration_db, "upgrade", "061")  # repetir no falla
        _alembic(migration_db, "downgrade", "060")
        for table in TABLES:
            assert await conn.fetchval(f"SELECT to_regclass('{table}')") is None
        _alembic(migration_db, "upgrade", "061")
    finally:
        await conn.close()
