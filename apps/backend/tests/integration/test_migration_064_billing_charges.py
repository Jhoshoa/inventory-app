"""Migración 064 (cuenta de cobro) contra Postgres real: tablas nuevas vacías, los pagos de
antes quedan fuera del saldo (`in_ledger` falso), un solo cargo de período vigente por tienda y
fecha, montos positivos; se puede repetir y bajar."""

import uuid
from datetime import UTC, datetime
from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import TEST_DATABASE_URL, _alembic, _plain, _with_database

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="migración contra Postgres")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m064"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def test_creates_the_ledger_leaving_old_payments_out(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "063")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        store = uuid.uuid4()
        now = datetime.now(UTC)
        await conn.execute("INSERT INTO stores (id, name, timezone) VALUES ($1, 'Vieja', 'America/La_Paz')", store)
        await conn.execute(
            "INSERT INTO billing_payments (id, store_id, reference, amount, currency, months, paid_at, recorded_by_email, created_at)"
            " VALUES ($1, $2, 'OLD-1', 70, 'BOB', 1, $3, 'a@b.c', $3)",
            uuid.uuid4(), store, now,
        )
        _alembic(migration_db, "upgrade", "064")

        assert await conn.fetchval("SELECT in_ledger FROM billing_payments WHERE reference = 'OLD-1'") is False
        assert await conn.fetchval("SELECT count(*) FROM billing_charges") == 0

        insert = (
            "INSERT INTO billing_charges (id, store_id, kind, concept, period_start, amount, status, created_by_email, created_at)"
            " VALUES ($1, $2, $3, 'Mes', $4, $5, 'active', 'a@b.c', $4)"
        )
        await conn.execute(insert, uuid.uuid4(), store, "period", now, 70)
        with pytest.raises(asyncpg.UniqueViolationError):
            await conn.execute(insert, uuid.uuid4(), store, "period", now, 70)
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute(insert, uuid.uuid4(), store, "adjustment", now, 0)
        # Un ajuste el mismo día no choca con el cargo del mes.
        await conn.execute(insert, uuid.uuid4(), store, "adjustment", now, 5)

        _alembic(migration_db, "upgrade", "064")  # repetir no hace nada
        _alembic(migration_db, "downgrade", "063")
        tables = {r["tablename"] for r in await conn.fetch("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")}
        assert "billing_charges" not in tables and "billing_charge_lines" not in tables
        columns = {r["column_name"] for r in await conn.fetch(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'billing_payments'")}
        assert "in_ledger" not in columns
    finally:
        await conn.close()
