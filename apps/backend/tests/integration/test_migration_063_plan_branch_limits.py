"""Migración 063 (tope de sucursales en el plan) contra Postgres real: los planes que traen
Multi-sucursal quedan con tope 5 y los demás sin tope, todos con 1 sucursal incluida; no
acepta un tope menor que las incluidas; no cambia precios; se puede repetir y bajar."""

from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import TEST_DATABASE_URL, _alembic, _plain, _with_database

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="migración contra Postgres")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m063"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def test_sets_the_caps_without_touching_prices_and_downgrades(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "062")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        prices_before = await conn.fetch("SELECT code, monthly_price, extra_branch_price FROM plans ORDER BY code")
        _alembic(migration_db, "upgrade", "063")
        rows = {r["code"]: (r["branches_included"], r["branches_max"]) for r in await conn.fetch("SELECT * FROM plans")}
        assert rows == {"multi_branch": (1, 5), "standard": (1, None)}
        assert await conn.fetch("SELECT code, monthly_price, extra_branch_price FROM plans ORDER BY code") == prices_before

        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute("UPDATE plans SET branches_included = 3, branches_max = 2 WHERE code = 'multi_branch'")
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute("UPDATE plans SET branches_included = 0 WHERE code = 'standard'")

        _alembic(migration_db, "stamp", "062")
        _alembic(migration_db, "upgrade", "063")  # repetir no falla
        _alembic(migration_db, "downgrade", "062")
        columns = {r["column_name"] for r in await conn.fetch(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'plans'"
        )}
        assert not {"branches_included", "branches_max"} & columns
        _alembic(migration_db, "upgrade", "063")
    finally:
        await conn.close()
