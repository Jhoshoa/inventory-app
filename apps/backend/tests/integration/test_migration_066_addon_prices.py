"""Migración 066 (complementos con precio) contra Postgres real: tabla nueva vacía, precio
positivo, las filas que ya existen quedan sin cobrar; se puede repetir y bajar."""

import uuid
from datetime import UTC, datetime
from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import TEST_DATABASE_URL, _alembic, _plain, _with_database

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="migración contra Postgres")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m066"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def test_existing_rows_stay_free_and_it_downgrades(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "065")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        store, now = uuid.uuid4(), datetime.now(UTC)
        await conn.execute("INSERT INTO stores (id, name, timezone) VALUES ($1, 'A', 'America/La_Paz')", store)
        await conn.execute(
            "INSERT INTO store_features (id, store_id, feature, enabled, source, granted_at)"
            " VALUES ($1, $2, 'transfers', true, 'manual', $3)",
            uuid.uuid4(),
            store,
            now,
        )

        _alembic(migration_db, "upgrade", "066")
        assert await conn.fetchval("SELECT charged FROM store_features") is False
        assert await conn.fetchval("SELECT count(*) FROM feature_prices") == 0
        insert = "INSERT INTO feature_prices (feature_key, monthly_price, updated_at, updated_by_email) VALUES ($1, $2, $3, 'a@b.c')"
        await conn.execute(insert, "transfers", 15, now)
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute(insert, "consolidated_reports", 0, now)

        _alembic(migration_db, "upgrade", "066")
        _alembic(migration_db, "downgrade", "065")
        tables = {r["tablename"] for r in await conn.fetch("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")}
        assert "feature_prices" not in tables
        columns = {r["column_name"] for r in await conn.fetch(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'store_features'"
        )}
        assert "charged" not in columns
    finally:
        await conn.close()
