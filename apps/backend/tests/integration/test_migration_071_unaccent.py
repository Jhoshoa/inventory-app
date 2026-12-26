"""Migración 071 contra Postgres real: crea la extensión unaccent, se puede repetir y bajar."""

from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import TEST_DATABASE_URL, _alembic, _plain, _with_database

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="migración contra Postgres")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m071"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _installed(conn) -> bool:
    return bool(await conn.fetchval("SELECT count(*) FROM pg_extension WHERE extname = 'unaccent'"))


async def test_creates_unaccent_and_it_downgrades(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "070")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        assert not await _installed(conn)

        _alembic(migration_db, "upgrade", "071")
        assert await _installed(conn)
        assert await conn.fetchval("SELECT unaccent(lower('Ñandú Café'))") == "nandu cafe"

        _alembic(migration_db, "upgrade", "071")  # repetir no cambia nada
        _alembic(migration_db, "downgrade", "070")
        assert not await _installed(conn)
        _alembic(migration_db, "upgrade", "071")
        assert await _installed(conn)
    finally:
        await conn.close()
