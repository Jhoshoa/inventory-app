"""Migración 060 (sucursales de cada invitación) contra Postgres real: crea la tabla vacía,
no acepta una sucursal de otro negocio, borra las filas con su invitación, se puede
repetir y bajar."""

import uuid
from datetime import UTC, datetime, timedelta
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
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m060"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _invitation(conn, store_id) -> uuid.UUID:
    inviter = await conn.fetchval("SELECT id FROM users WHERE store_id = $1 LIMIT 1", store_id)
    invitation_id = uuid.uuid4()
    await conn.execute(
        "INSERT INTO user_invitations (id, store_id, email, role, token_hash, status, expires_at, invited_by_user_id, send_count) "
        "VALUES ($1, $2, $3, 'cashier', $4, 'pending', $5, $6, 1)",
        invitation_id, store_id, f"{invitation_id.hex[:8]}@local.test", invitation_id.hex,
        datetime.now(UTC) + timedelta(days=7), inviter,
    )
    return invitation_id


async def test_creates_the_table_checks_the_store_cascades_and_downgrades(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "055")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        await _seed_two_stores(conn)
        _alembic(migration_db, "upgrade", "060")
        assert await conn.fetchval("SELECT COUNT(*) FROM user_invitation_branches") == 0

        invitation = await _invitation(conn, STORE_A)
        branch_a = await conn.fetchval("SELECT id FROM branches WHERE store_id = $1", STORE_A)
        branch_b = await conn.fetchval("SELECT id FROM branches WHERE store_id = $1", STORE_B)
        await conn.execute(
            "INSERT INTO user_invitation_branches (invitation_id, branch_id, store_id) VALUES ($1, $2, $3)",
            invitation, branch_a, STORE_A,
        )
        # Una sucursal de otro negocio no entra.
        with pytest.raises(asyncpg.ForeignKeyViolationError):
            await conn.execute(
                "INSERT INTO user_invitation_branches (invitation_id, branch_id, store_id) VALUES ($1, $2, $3)",
                invitation, branch_b, STORE_A,
            )
        await conn.execute("DELETE FROM user_invitations WHERE id = $1", invitation)
        assert await conn.fetchval("SELECT COUNT(*) FROM user_invitation_branches") == 0

        _alembic(migration_db, "stamp", "059")
        _alembic(migration_db, "upgrade", "060")  # repetir no falla
        _alembic(migration_db, "downgrade", "059")
        assert await conn.fetchval("SELECT to_regclass('user_invitation_branches')") is None
        _alembic(migration_db, "upgrade", "060")
    finally:
        await conn.close()
