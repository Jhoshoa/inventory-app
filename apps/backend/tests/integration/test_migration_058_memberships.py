"""Migración 058 (membresías) contra Postgres real.

Corre solo con TEST_DATABASE_URL de Postgres. Usa su propia base desechable: migra hasta
057 con dos negocios (dueños, un cajero activo, uno inactivo y una cuenta sin negocio), sube
a 058 y revisa la copia, el trigger de escritura doble (también para el código que no sabe
de membresías), que se puede repetir y bajar, y que una base con datos raros aborta sin
dejar nada.
"""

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
    _seed_two_stores,
    _with_database,
)
from tests.integration.test_migration_057_product_stock import _alembic_fails

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="la migración usa SQL de Postgres (trigger, plpgsql)"
)

CASHIER_A = uuid.UUID("00000000-0000-0000-0000-00000000a006")
FORMER_A = uuid.UUID("00000000-0000-0000-0000-00000000a007")
NO_STORE = uuid.UUID("00000000-0000-0000-0000-00000000c001")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m058"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _at_057_with_people(url: str):
    import asyncpg

    _alembic(url, "upgrade", "055")
    conn = await asyncpg.connect(_plain(url))
    await _seed_two_stores(conn)
    _alembic(url, "upgrade", "057")
    for user_id, store_id, role, active in (
        (CASHIER_A, STORE_A, "cashier", True),
        (FORMER_A, STORE_A, "cashier", False),
        (NO_STORE, None, "cashier", True),
    ):
        await conn.execute(
            "INSERT INTO users (id, email, store_id, role, is_active) VALUES ($1, $2, $3, $4, $5)",
            user_id, f"{user_id.hex[-4:]}@local.test", store_id, role, active,
        )
    return conn


async def _membership(conn, user_id, store_id):
    return await conn.fetchrow(
        "SELECT id, role, is_active FROM memberships WHERE user_id = $1 AND store_id = $2", user_id, store_id
    )


async def _branches(conn, membership_id) -> set:
    rows = await conn.fetch("SELECT branch_id FROM membership_branches WHERE membership_id = $1", membership_id)
    return {row["branch_id"] for row in rows}


async def _primary(conn, store_id):
    return await conn.fetchval("SELECT id FROM branches WHERE store_id = $1 AND is_primary", store_id)


async def test_copies_every_person_and_mirrors_later_changes(migration_db):
    conn = await _at_057_with_people(migration_db)
    try:
        _alembic(migration_db, "upgrade", "058")

        # Una por persona con negocio; la cuenta sin negocio no tiene.
        assert await conn.fetchval("SELECT COUNT(*) FROM memberships") == 4
        assert await conn.fetchval("SELECT COUNT(*) FROM memberships WHERE user_id = $1", NO_STORE) == 0
        owner_a, owner_b = await _membership(conn, OWNER_A, STORE_A), await _membership(conn, OWNER_B, STORE_B)
        cashier, former = await _membership(conn, CASHIER_A, STORE_A), await _membership(conn, FORMER_A, STORE_A)
        assert (owner_a["role"], owner_a["is_active"], owner_b["role"]) == ("owner", True, "owner")
        assert (cashier["role"], cashier["is_active"]) == ("cashier", True)
        assert (former["role"], former["is_active"]) == ("cashier", False)
        assert await _branches(conn, owner_a["id"]) == set()
        primary_a = await _primary(conn, STORE_A)
        assert await _branches(conn, cashier["id"]) == {primary_a}
        assert await _branches(conn, former["id"]) == {primary_a}

        # Código que no sabe de membresías (el de hoy, o el anterior si se vuelve atrás).
        await conn.execute("UPDATE users SET is_active = false WHERE id = $1", CASHIER_A)
        assert (await _membership(conn, CASHIER_A, STORE_A))["is_active"] is False
        await conn.execute("UPDATE users SET role = 'owner', is_active = true WHERE id = $1", FORMER_A)
        changed = await _membership(conn, FORMER_A, STORE_A)
        assert (changed["role"], changed["is_active"], changed["id"]) == ("owner", True, former["id"])

        await conn.execute("UPDATE users SET store_id = $1 WHERE id = $2", STORE_B, NO_STORE)
        joined = await _membership(conn, NO_STORE, STORE_B)
        assert (joined["role"], joined["is_active"]) == ("cashier", True)
        assert await _branches(conn, joined["id"]) == {await _primary(conn, STORE_B)}

        new = uuid.uuid4()
        await conn.execute(
            "INSERT INTO users (id, email, store_id, role, is_active) VALUES ($1, 'n@local.test', $2, 'cashier', true)",
            new, STORE_A,
        )
        assert (await _membership(conn, new, STORE_A))["role"] == "cashier"

        # Seguridad: RLS como todas las tablas y la función no se puede llamar desde la API pública.
        for table in ("memberships", "membership_branches"):
            assert await conn.fetchval("SELECT relrowsecurity FROM pg_class WHERE relname = $1", table), table
        acl = await conn.fetchval("SELECT proacl::text FROM pg_proc WHERE proname = 'mirror_membership'")
        entries = acl.strip("{}").replace('"', "").split(",")
        assert entries and not any(entry.startswith("=") for entry in entries), acl
        assert await conn.fetchval(
            "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'sales' AND column_name = 'synced_by_user_id'"
        ) == 1
    finally:
        await conn.close()


async def test_rerun_downgrade_and_upgrade_again(migration_db):
    conn = await _at_057_with_people(migration_db)
    try:
        _alembic(migration_db, "upgrade", "058")
        await conn.execute("UPDATE users SET is_active = false WHERE id = $1", CASHIER_A)

        _alembic(migration_db, "stamp", "057")
        _alembic(migration_db, "upgrade", "058")
        assert await conn.fetchval("SELECT COUNT(*) FROM memberships") == 4
        assert (await _membership(conn, CASHIER_A, STORE_A))["is_active"] is False

        # Bajar: users sigue al día, no se pierde nada.
        _alembic(migration_db, "downgrade", "057")
        assert await conn.fetchval("SELECT to_regclass('memberships')") is None
        assert await conn.fetchval("SELECT is_active FROM users WHERE id = $1", CASHIER_A) is False
        await conn.execute("UPDATE users SET is_active = true WHERE id = $1", CASHIER_A)

        _alembic(migration_db, "upgrade", "058")
        assert (await _membership(conn, CASHIER_A, STORE_A))["is_active"] is True
    finally:
        await conn.close()


async def test_downgrade_refuses_when_a_person_is_in_several_stores(migration_db):
    conn = await _at_057_with_people(migration_db)
    try:
        _alembic(migration_db, "upgrade", "058")
        # Fase 2: una persona en dos negocios (users solo guarda uno).
        await conn.execute(
            "INSERT INTO memberships (id, user_id, store_id, role) VALUES ($1, $2, $3, 'cashier')",
            uuid.uuid4(), CASHIER_A, STORE_B,
        )

        assert "varios negocios" in _alembic_fails(migration_db, "downgrade", "057")
        # Abortó entera: el trigger sigue.
        await conn.execute("UPDATE users SET is_active = false WHERE id = $1", CASHIER_A)
        assert (await _membership(conn, CASHIER_A, STORE_A))["is_active"] is False
    finally:
        await conn.close()


async def test_unknown_role_aborts_without_leaving_anything(migration_db):
    conn = await _at_057_with_people(migration_db)
    try:
        await conn.execute("UPDATE users SET role = 'admin' WHERE id = $1", CASHIER_A)

        assert "rol desconocido" in _alembic_fails(migration_db, "upgrade", "058")
        assert await conn.fetchval("SELECT to_regclass('memberships')") is None
        assert await conn.fetchval("SELECT version_num FROM alembic_version") == "057"
    finally:
        await conn.close()
