"""Migración 065 (solicitudes de la cuenta) contra Postgres real: tabla nueva vacía, tipos y
estados válidos, una sola alta por clave; se puede repetir y bajar."""

import uuid
from datetime import UTC, datetime
from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import TEST_DATABASE_URL, _alembic, _plain, _with_database

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="migración contra Postgres")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m065"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def test_creates_the_requests_table_and_downgrades(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "065")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        store, user, now = uuid.uuid4(), uuid.uuid4(), datetime.now(UTC)
        await conn.execute("INSERT INTO stores (id, name, timezone) VALUES ($1, 'A', 'America/La_Paz')", store)
        await conn.execute(
            "INSERT INTO users (id, email, role, store_id, is_active) VALUES ($1, 'a@b.c', 'owner', $2, true)", user, store
        )
        insert = (
            "INSERT INTO store_requests (id, user_id, user_email, kind, status, idempotency_key, created_at)"
            " VALUES ($1, $2, 'a@b.c', $3, $4, $5, $6)"
        )
        assert await conn.fetchval("SELECT count(*) FROM store_requests") == 0
        await conn.execute(insert, uuid.uuid4(), user, "new_store", "approved", "k-1", now)
        with pytest.raises(asyncpg.UniqueViolationError):
            await conn.execute(insert, uuid.uuid4(), user, "new_store", "approved", "k-1", now)
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute(insert, uuid.uuid4(), user, "other", "open", None, now)
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute(insert, uuid.uuid4(), user, "feature", "maybe", None, now)

        _alembic(migration_db, "upgrade", "065")
        _alembic(migration_db, "downgrade", "064")
        tables = {r["tablename"] for r in await conn.fetch("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")}
        assert "store_requests" not in tables
    finally:
        await conn.close()
