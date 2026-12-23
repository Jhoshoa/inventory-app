"""Migración 059 (permisos extra del cajero) contra Postgres real: agrega la columna
vacía en todas las tiendas (nadie gana permisos), se puede repetir sin tocar lo que el
dueño eligió, y bajar."""

import json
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
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m059"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _permissions(conn, store_id):
    return json.loads(await conn.fetchval("SELECT cashier_permissions::text FROM stores WHERE id = $1", store_id))


async def test_adds_an_empty_list_rerun_keeps_choices_and_downgrade(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "055")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        await _seed_two_stores(conn)
        _alembic(migration_db, "upgrade", "059")
        assert await _permissions(conn, STORE_A) == []
        assert await _permissions(conn, STORE_B) == []

        await conn.execute("UPDATE stores SET cashier_permissions = '[\"sales.void_own\"]' WHERE id = $1", STORE_A)
        _alembic(migration_db, "stamp", "058")
        _alembic(migration_db, "upgrade", "059")
        assert await _permissions(conn, STORE_A) == ["sales.void_own"]

        _alembic(migration_db, "downgrade", "058")
        assert await conn.fetchval(
            "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'stores' AND column_name = 'cashier_permissions'"
        ) == 0
        _alembic(migration_db, "upgrade", "059")
        assert await _permissions(conn, STORE_A) == []
    finally:
        await conn.close()
