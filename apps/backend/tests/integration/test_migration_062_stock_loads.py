"""Migración 062 (cargas por CSV) contra Postgres real: crea la tabla vacía, no acepta una
sucursal de otro negocio, una clave repetida ni cantidades en 0; se puede repetir y bajar."""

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


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m062"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


INSERT = (
    "INSERT INTO stock_loads (id, store_id, branch_id, content_hash, rows, units, created_at) "
    "VALUES ($1, $2, $3, $4, $5, $6, now())"
)


async def test_creates_the_table_with_its_rules_and_downgrades(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "055")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        await _seed_two_stores(conn)
        _alembic(migration_db, "upgrade", "062")
        assert await conn.fetchval("SELECT COUNT(*) FROM stock_loads") == 0

        principal = await conn.fetchval("SELECT id FROM branches WHERE store_id = $1 AND is_primary", STORE_A)
        other_store = await conn.fetchval("SELECT id FROM branches WHERE store_id = $1", STORE_B)
        key = uuid.uuid4()
        await conn.execute(INSERT, key, STORE_A, principal, "a" * 64, 1, 5)

        with pytest.raises(asyncpg.UniqueViolationError):
            await conn.execute(INSERT, key, STORE_A, principal, "a" * 64, 1, 5)
        with pytest.raises(asyncpg.ForeignKeyViolationError):
            await conn.execute(INSERT, uuid.uuid4(), STORE_A, other_store, "a" * 64, 1, 5)
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute(INSERT, uuid.uuid4(), STORE_A, principal, "a" * 64, 1, 0)

        _alembic(migration_db, "stamp", "061")
        _alembic(migration_db, "upgrade", "062")  # repetir no falla
        _alembic(migration_db, "downgrade", "061")
        assert await conn.fetchval("SELECT to_regclass('stock_loads')") is None
        _alembic(migration_db, "upgrade", "062")
    finally:
        await conn.close()
