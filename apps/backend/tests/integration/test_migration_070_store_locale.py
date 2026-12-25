"""Migración 070 (plan Internacional I1) contra Postgres real: las tiendas que ya existen
quedan en Bolivia, el formato se revisa en la base, se puede repetir y bajar."""

import uuid
from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import TEST_DATABASE_URL, _alembic, _plain, _with_database

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="migración contra Postgres")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m070"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _columns(conn) -> set[str]:
    rows = await conn.fetch("SELECT column_name FROM information_schema.columns WHERE table_name = 'stores'")
    return {r["column_name"] for r in rows}


async def test_existing_stores_stay_in_bolivia_and_it_downgrades(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "069")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        stores = [uuid.uuid4(), uuid.uuid4()]
        for store in stores:
            await conn.execute("INSERT INTO stores (id, name, timezone) VALUES ($1, 'A', 'America/La_Paz')", store)

        _alembic(migration_db, "upgrade", "070")

        rows = await conn.fetch("SELECT country, currency, locale, timezone, count(*) FROM stores GROUP BY 1, 2, 3, 4")
        assert [tuple(r) for r in rows] == [("BO", "BOB", "es-BO", "America/La_Paz", 2)]
        # Una tienda nueva sin decir nada también queda en Bolivia.
        await conn.execute("INSERT INTO stores (id, name, timezone) VALUES ($1, 'B', 'America/La_Paz')", uuid.uuid4())
        assert await conn.fetchval("SELECT count(*) FROM stores WHERE currency = 'BOB'") == 3
        # El formato se revisa en la base (la lista permitida, en el código).
        await conn.execute("UPDATE stores SET country = 'CL', currency = 'CLP', locale = 'es-CL' WHERE id = $1", stores[0])
        for bad in ("UPDATE stores SET country = 'cl'", "UPDATE stores SET currency = 'Bs.'"):
            with pytest.raises(asyncpg.CheckViolationError):
                await conn.execute(bad)

        _alembic(migration_db, "upgrade", "070")  # repetir no cambia nada
        _alembic(migration_db, "downgrade", "069")
        assert not {"country", "currency", "locale"} & await _columns(conn)
        assert await conn.fetchval("SELECT count(*) FROM stores") == 3
        _alembic(migration_db, "upgrade", "070")
        assert await conn.fetchval("SELECT count(*) FROM stores WHERE country = 'BO'") == 3
    finally:
        await conn.close()
