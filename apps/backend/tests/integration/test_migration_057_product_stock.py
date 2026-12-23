"""Migración 057 (stock por sucursal) contra Postgres real.

Corre solo con TEST_DATABASE_URL de Postgres (en el CI, el segundo paso de tests). Usa su
propia base desechable: migra hasta 056 con dos negocios cargados, sube a 057 y revisa la
copia, el trigger de escritura doble (también para el código que no sabe de
product_stock), que se puede repetir y bajar, y que una base con datos raros aborta sin
dejar nada.
"""

import os
import subprocess
import sys
import uuid
from urllib.parse import urlsplit

import pytest

from tests.integration.test_migration_056_branches import (
    BACKEND_DIR,
    PRODUCT_A,
    STORE_A,
    STORE_B,
    TEST_DATABASE_URL,
    _alembic,
    _plain,
    _seed_two_stores,
    _with_database,
)

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="la migración usa SQL de Postgres (trigger, plpgsql)"
)

PRODUCT_B = uuid.UUID("00000000-0000-0000-0000-00000000b003")
DELETED_A = uuid.UUID("00000000-0000-0000-0000-00000000a005")


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    name = f"{urlsplit(TEST_DATABASE_URL).path.lstrip('/')}_m057"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    try:
        yield _with_database(TEST_DATABASE_URL, name)
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


def _alembic_fails(url: str, *args: str) -> str:
    result = subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND_DIR,
        env={**os.environ, "DATABASE_URL": url},
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert result.returncode != 0, "debía fallar"
    return result.stderr


async def _at_056_with_data(url: str):
    import asyncpg

    _alembic(url, "upgrade", "055")
    conn = await asyncpg.connect(_plain(url))
    await _seed_two_stores(conn)
    _alembic(url, "upgrade", "056")
    await conn.execute(
        "INSERT INTO products (id, store_id, name, price, stock, min_stock) VALUES ($1, $2, 'Leche', 9, 12, 4)",
        PRODUCT_B, STORE_B,
    )
    await conn.execute(
        "INSERT INTO products (id, store_id, name, price, stock, min_stock, deleted_at) "
        "VALUES ($1, $2, 'Viejo', 1, 2, 0, now())",
        DELETED_A, STORE_A,
    )
    return conn


async def _row(conn, product_id):
    return await conn.fetchrow(
        "SELECT ps.quantity, ps.min_stock, ps.version, ps.store_id FROM product_stock ps "
        "JOIN branches b ON b.id = ps.branch_id AND b.is_primary WHERE ps.product_id = $1",
        product_id,
    )


async def test_copies_every_product_to_its_primary_and_mirrors_later_changes(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        _alembic(migration_db, "upgrade", "057")

        assert await conn.fetchval("SELECT COUNT(*) FROM product_stock") == 3
        a, b, deleted = await _row(conn, PRODUCT_A), await _row(conn, PRODUCT_B), await _row(conn, DELETED_A)
        assert (a["quantity"], a["min_stock"], a["store_id"]) == (7, 1, STORE_A)
        assert (b["quantity"], b["min_stock"], b["store_id"]) == (12, 4, STORE_B)
        assert (deleted["quantity"], deleted["min_stock"]) == (2, 0)

        # Código que no sabe de product_stock (el de hoy, o el anterior si se vuelve atrás).
        await conn.execute("UPDATE products SET stock = stock - 3 WHERE id = $1", PRODUCT_A)
        a = await _row(conn, PRODUCT_A)
        assert (a["quantity"], a["version"]) == (4, 2)
        await conn.execute("UPDATE products SET price = 11, stock = stock WHERE id = $1", PRODUCT_A)
        assert (await _row(conn, PRODUCT_A))["version"] == 2
        await conn.execute("UPDATE products SET min_stock = 6 WHERE id = $1", PRODUCT_A)
        assert (await _row(conn, PRODUCT_A))["min_stock"] == 6

        new = uuid.uuid4()
        await conn.execute(
            "INSERT INTO products (id, store_id, name, price, stock) VALUES ($1, $2, 'Sal', 3, 5)", new, STORE_B
        )
        assert (await _row(conn, new))["quantity"] == 5

        # La venta que dejaría el stock negativo falla en las dos tablas a la vez.
        import asyncpg

        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute("UPDATE products SET stock = -1 WHERE id = $1", PRODUCT_A)
        assert (await _row(conn, PRODUCT_A))["quantity"] == 4

        # Seguridad: RLS como todas las tablas y la función no se puede llamar desde la API pública.
        assert await conn.fetchval("SELECT relrowsecurity FROM pg_class WHERE relname = 'product_stock'")
        acl = await conn.fetchval("SELECT proacl::text FROM pg_proc WHERE proname = 'mirror_product_stock'")
        # PUBLIC aparece como una entrada sin nombre ("=X/dueño"); solo debe quedar el dueño.
        entries = acl.strip("{}").replace('"', "").split(",")
        assert entries and not any(entry.startswith("=") for entry in entries), acl
    finally:
        await conn.close()


async def test_rerun_downgrade_and_upgrade_again(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        _alembic(migration_db, "upgrade", "057")
        await conn.execute("UPDATE products SET stock = 1 WHERE id = $1", PRODUCT_A)

        # Correrla otra vez sobre la tabla ya creada (p. ej. un reinicio a mitad): no cambia nada.
        _alembic(migration_db, "stamp", "056")
        _alembic(migration_db, "upgrade", "057")
        assert await conn.fetchval("SELECT COUNT(*) FROM product_stock") == 3
        assert (await _row(conn, PRODUCT_A))["quantity"] == 1

        # Bajar: products sigue al día, no se pierde nada.
        _alembic(migration_db, "downgrade", "056")
        assert await conn.fetchval("SELECT to_regclass('product_stock')") is None
        assert await conn.fetchval("SELECT stock FROM products WHERE id = $1", PRODUCT_A) == 1
        await conn.execute("UPDATE products SET stock = 2 WHERE id = $1", PRODUCT_A)

        _alembic(migration_db, "upgrade", "057")
        assert (await _row(conn, PRODUCT_A))["quantity"] == 2
    finally:
        await conn.close()


async def test_downgrade_refuses_when_another_branch_has_stock(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        _alembic(migration_db, "upgrade", "057")
        second = uuid.uuid4()
        await conn.execute(
            "INSERT INTO branches (id, store_id, name, is_primary) VALUES ($1, $2, 'Centro', false)", second, STORE_A
        )
        await conn.execute(
            "INSERT INTO product_stock (product_id, branch_id, store_id, quantity) VALUES ($1, $2, $3, 5)",
            PRODUCT_A, second, STORE_A,
        )

        assert "sucursales que no son la Principal" in _alembic_fails(migration_db, "downgrade", "056")
        # Abortó entera: el trigger sigue.
        await conn.execute("UPDATE products SET stock = 3 WHERE id = $1", PRODUCT_A)
        assert (await _row(conn, PRODUCT_A))["quantity"] == 3
    finally:
        await conn.close()


async def test_negative_stock_aborts_without_leaving_anything(migration_db):
    conn = await _at_056_with_data(migration_db)
    try:
        await conn.execute("UPDATE products SET stock = -2 WHERE id = $1", PRODUCT_B)

        assert "stock mínimo negativo" in _alembic_fails(migration_db, "upgrade", "057")
        assert await conn.fetchval("SELECT to_regclass('product_stock')") is None
        assert await conn.fetchval("SELECT version_num FROM alembic_version") == "056"
    finally:
        await conn.close()
