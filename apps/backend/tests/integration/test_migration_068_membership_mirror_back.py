"""Migración 068 (Fase 6b) contra Postgres real: con dos negocios, lo que se escribe en
memberships vuelve a users (solo para quien está en un único negocio) y lo que escribe el
código anterior en users sigue llegando a memberships, sin bucle; si los dos lados no están
iguales, aborta sin dejar nada; se puede repetir y bajar."""

import uuid
from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import (
    OWNER_A,
    OWNER_B,
    STORE_A,
    STORE_B,
    TEST_DATABASE_URL,
    _alembic,
    _plain,
    _with_database,
)
from tests.integration.test_migration_057_product_stock import _alembic_fails, _at_056_with_data

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="trigger de Postgres")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m068"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _user(conn, user_id):
    return tuple(await conn.fetchrow("SELECT store_id, role, is_active FROM users WHERE id = $1", user_id))


async def _member(conn, user_id, store_id):
    return tuple(
        await conn.fetchrow(
            "SELECT role, is_active FROM memberships WHERE user_id = $1 AND store_id = $2", user_id, store_id
        )
    )


async def test_both_directions_without_a_loop_and_it_downgrades(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        _alembic(migration_db, "upgrade", "068")
        cashier = uuid.uuid4()
        # Código anterior: crea la persona en users; la 058 crea su membresía.
        await conn.execute(
            "INSERT INTO users (id, email, store_id, role, is_active) VALUES ($1, 'c@x.test', $2, 'cashier', true)",
            cashier, STORE_A,
        )
        assert await _member(conn, cashier, STORE_A) == ("cashier", True)

        # Camino nuevo (6b): se escribe la membresía; users la sigue (068), sin bucle.
        await conn.execute(
            "UPDATE memberships SET role = 'manager', is_active = false WHERE user_id = $1", cashier
        )
        assert await _user(conn, cashier) == (STORE_A, "manager", False)
        assert await _member(conn, cashier, STORE_A) == ("manager", False)

        # Una persona nueva solo en memberships (como la escribe ahora la app).
        newcomer = uuid.uuid4()
        await conn.execute("INSERT INTO users (id, email) VALUES ($1, 'n@x.test')", newcomer)
        await conn.execute(
            "INSERT INTO memberships (id, user_id, store_id, role, is_active, created_at, updated_at) "
            "VALUES (gen_random_uuid(), $1, $2, 'cashier', true, now(), now())",
            newcomer, STORE_B,
        )
        assert await _user(conn, newcomer) == (STORE_B, "cashier", True)

        # Con dos negocios, una baja en uno no toca users (no la saca de los dos).
        await conn.execute(
            "INSERT INTO memberships (id, user_id, store_id, role, is_active, created_at, updated_at) "
            "VALUES (gen_random_uuid(), $1, $2, 'cashier', true, now(), now())",
            OWNER_A, STORE_B,
        )
        await conn.execute(
            "UPDATE memberships SET is_active = false WHERE user_id = $1 AND store_id = $2", OWNER_A, STORE_A
        )
        assert await _user(conn, OWNER_A) == (STORE_A, "owner", True)

        # Código anterior otra vez: users → memberships (058), y la 068 no vuelve.
        await conn.execute("UPDATE users SET role = 'manager' WHERE id = $1", OWNER_B)
        assert await _member(conn, OWNER_B, STORE_B) == ("manager", True)

        _alembic(migration_db, "upgrade", "068")  # se puede repetir
        _alembic(migration_db, "downgrade", "067")
        triggers = {r["tgname"] for r in await conn.fetch("SELECT tgname FROM pg_trigger WHERE NOT tgisinternal")}
        assert "trg_memberships_mirror_back" not in triggers
        assert "trg_users_mirror_membership" in triggers  # el de la 058 sigue
        assert not await conn.fetchval("SELECT count(*) FROM pg_proc WHERE proname = 'mirror_membership_back'")
        _alembic(migration_db, "upgrade", "068")
    finally:
        await conn.close()


async def test_it_aborts_when_people_do_not_match(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        _alembic(migration_db, "upgrade", "067")
        await conn.execute("ALTER TABLE users DISABLE TRIGGER trg_users_mirror_membership")
        await conn.execute("UPDATE users SET role = 'cashier' WHERE id = $1", OWNER_B)
        await conn.execute("ALTER TABLE users ENABLE TRIGGER trg_users_mirror_membership")

        error = _alembic_fails(migration_db, "upgrade", "068")

        assert "068" in error and "reconcile_memberships" in error and "rol o estado distinto: 1" in error
        assert await conn.fetchval("SELECT version_num FROM alembic_version") == "067"
        assert not await conn.fetchval("SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_memberships_mirror_back'")
    finally:
        await conn.close()
