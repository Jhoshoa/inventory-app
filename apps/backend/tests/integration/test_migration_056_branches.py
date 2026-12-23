"""Migración 056 (sucursales) contra Postgres real, con datos como los de producción.

Corre solo con TEST_DATABASE_URL de Postgres (en el CI, el segundo paso de tests). Usa su
propia base desechable: migra hasta 055, carga dos negocios con datos, migra a 056 y
revisa que nada se perdió ni se cruzó, que se puede repetir y bajar, y que el trigger
(la red para el código anterior durante el despliegue) hace lo que promete.
"""

import os
import subprocess
import sys
import uuid
from datetime import UTC, date, datetime
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import pytest

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL") or ""
pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="la migración usa SQL de Postgres (trigger, plpgsql)"
)

BACKEND_DIR = Path(__file__).resolve().parents[2]
STORE_A = uuid.UUID("00000000-0000-0000-0000-00000000a001")
STORE_B = uuid.UUID("00000000-0000-0000-0000-00000000b001")
OWNER_A = uuid.UUID("00000000-0000-0000-0000-00000000a002")
OWNER_B = uuid.UUID("00000000-0000-0000-0000-00000000b002")
PRODUCT_A = uuid.UUID("00000000-0000-0000-0000-00000000a003")
DAY_A = uuid.UUID("00000000-0000-0000-0000-00000000a004")
TODAY = date(2026, 12, 23)


def _with_database(url: str, name: str) -> str:
    parts = urlsplit(url)
    return urlunsplit(parts._replace(path=f"/{name}"))


def _plain(url: str) -> str:
    return url.replace("postgresql+asyncpg://", "postgresql://", 1)


def _alembic(url: str, *args: str) -> None:
    result = subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND_DIR,
        env={**os.environ, "DATABASE_URL": url},
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert result.returncode == 0, result.stderr[-3000:]


@pytest.fixture
async def migration_db():
    asyncpg = pytest.importorskip("asyncpg")
    base_name = urlsplit(TEST_DATABASE_URL).path.lstrip("/")
    name = f"{base_name}_m056"
    admin = await asyncpg.connect(_plain(TEST_DATABASE_URL))
    await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
    await admin.execute(f'CREATE DATABASE "{name}"')
    url = _with_database(TEST_DATABASE_URL, name)
    try:
        yield url
    finally:
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await admin.close()


async def _seed_two_stores(conn) -> None:
    now = datetime.now(UTC)
    for store, owner, label in ((STORE_A, OWNER_A, "A"), (STORE_B, OWNER_B, "B")):
        await conn.execute(
            "INSERT INTO stores (id, name, address, phone, timezone) VALUES ($1, $2, $3, $4, 'America/La_Paz')",
            store, f"Tienda {label}", f"Calle {label}", "70000000",
        )
        await conn.execute(
            "INSERT INTO users (id, email, store_id, role, is_active) VALUES ($1, $2, $3, 'owner', true)",
            owner, f"duena-{label.lower()}@local.test", store,
        )
    await conn.execute(
        "INSERT INTO products (id, store_id, name, price, stock) VALUES ($1, $2, 'Arroz', 10, 7)", PRODUCT_A, STORE_A
    )
    await conn.execute(
        "INSERT INTO store_business_days (id, store_id, business_date, status, opened_at, opened_by_user_id) "
        "VALUES ($1, $2, $3, 'open', $4, $5)",
        DAY_A, STORE_A, TODAY, now, OWNER_A,
    )
    for _ in range(3):
        await conn.execute(
            "INSERT INTO sales (id, store_id, total, business_day_id, business_date) VALUES ($1, $2, 10, $3, $4)",
            uuid.uuid4(), STORE_A, DAY_A, TODAY,
        )
    await conn.execute(
        "INSERT INTO sales (id, store_id, total) VALUES ($1, $2, 5)", uuid.uuid4(), STORE_B
    )
    await conn.execute(
        "INSERT INTO stock_movements (id, store_id, product_id, movement_type, quantity_delta, stock_after) "
        "VALUES ($1, $2, $3, 'manual_add', 7, 7)",
        uuid.uuid4(), STORE_A, PRODUCT_A,
    )
    await conn.execute(
        "INSERT INTO cash_movements (id, store_id, business_day_id, movement_type, amount, occurred_at, "
        "created_at, created_by_user_id) VALUES ($1, $2, $3, 'cash_in', 50, $4, $4, $5)",
        uuid.uuid4(), STORE_A, DAY_A, now, OWNER_A,
    )


async def _primary(conn, store) -> uuid.UUID:
    return await conn.fetchval("SELECT id FROM branches WHERE store_id = $1 AND is_primary", store)


async def test_migration_moves_everything_to_each_store_primary_branch(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "055")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        await _seed_two_stores(conn)

        _alembic(migration_db, "upgrade", "head")
        branches = await conn.fetch("SELECT store_id, name, address, is_primary, is_active, kind FROM branches")
        assert {(r["store_id"], r["name"], r["address"]) for r in branches} == {
            (STORE_A, "Principal", "Calle A"),
            (STORE_B, "Principal", "Calle B"),
        }
        assert all(r["is_primary"] and r["is_active"] and r["kind"] == "store" for r in branches)

        primary_a, primary_b = await _primary(conn, STORE_A), await _primary(conn, STORE_B)
        assert await conn.fetchval("SELECT COUNT(*) FROM sales WHERE branch_id = $1", primary_a) == 3
        assert await conn.fetchval("SELECT COUNT(*) FROM sales WHERE branch_id = $1", primary_b) == 1
        for table in ("store_business_days", "stock_movements", "cash_movements"):
            rows = await conn.fetch(f"SELECT branch_id FROM {table}")
            assert rows and {r["branch_id"] for r in rows} == {primary_a}, table

        # Repetirla no hace nada; bajarla y volver a subirla deja lo mismo.
        _alembic(migration_db, "upgrade", "head")
        assert await conn.fetchval("SELECT COUNT(*) FROM branches") == 2
        _alembic(migration_db, "downgrade", "055")
        assert await conn.fetchval("SELECT to_regclass('branches')") is None
        assert await conn.fetchval("SELECT COUNT(*) FROM sales") == 4
        _alembic(migration_db, "upgrade", "head")
        assert await conn.fetchval("SELECT COUNT(*) FROM sales WHERE branch_id IS NULL") == 0
    finally:
        await conn.close()


async def test_trigger_fills_the_branch_for_code_that_does_not_know_about_branches(migration_db):
    import asyncpg

    _alembic(migration_db, "upgrade", "055")
    conn = await asyncpg.connect(_plain(migration_db))
    try:
        await _seed_two_stores(conn)
        _alembic(migration_db, "upgrade", "head")
        primary_a = await _primary(conn, STORE_A)

        # Código anterior: inserta una venta sin branch_id → queda en la Principal.
        sale = uuid.uuid4()
        await conn.execute("INSERT INTO sales (id, store_id, total) VALUES ($1, $2, 3)", sale, STORE_A)
        assert await conn.fetchval("SELECT branch_id FROM sales WHERE id = $1", sale) == primary_a

        # Código anterior crea un negocio (sin Principal) y vende: recibe su Principal.
        store_c = uuid.uuid4()
        await conn.execute(
            "INSERT INTO stores (id, name, timezone) VALUES ($1, 'Tienda C', 'America/La_Paz')", store_c
        )
        await conn.execute("INSERT INTO sales (id, store_id, total) VALUES ($1, $2, 1)", uuid.uuid4(), store_c)
        assert await _primary(conn, store_c) is not None

        # Nunca la sucursal de otro negocio.
        with pytest.raises(asyncpg.ForeignKeyViolationError):
            await conn.execute(
                "INSERT INTO sales (id, store_id, branch_id, total) VALUES ($1, $2, $3, 1)",
                uuid.uuid4(), STORE_B, primary_a,
            )

        # Una segunda jornada el mismo día: no en la misma sucursal, sí en otra.
        second = uuid.uuid4()
        await conn.execute(
            "INSERT INTO branches (id, store_id, name, is_primary) VALUES ($1, $2, 'Centro', false)", second, STORE_A
        )
        insert_day = (
            "INSERT INTO store_business_days (id, store_id, branch_id, business_date, status, opened_at, "
            "opened_by_user_id) VALUES ($1, $2, $3, $4, 'open', now(), $5)"
        )
        with pytest.raises(asyncpg.UniqueViolationError):
            await conn.execute(insert_day, uuid.uuid4(), STORE_A, primary_a, TODAY, OWNER_A)
        await conn.execute(insert_day, uuid.uuid4(), STORE_A, second, TODAY, OWNER_A)

        # Con dos sucursales activas no se adivina: sin branch_id, se rechaza.
        with pytest.raises(asyncpg.NotNullViolationError, match="Falta la sucursal"):
            await conn.execute("INSERT INTO sales (id, store_id, total) VALUES ($1, $2, 1)", uuid.uuid4(), STORE_A)

        # Una sola Principal por negocio.
        with pytest.raises(asyncpg.UniqueViolationError):
            await conn.execute(
                "INSERT INTO branches (id, store_id, name, is_primary) VALUES ($1, $2, 'Otra', true)",
                uuid.uuid4(), STORE_A,
            )

        # Bajar con dos jornadas del mismo día en un negocio se niega (perdería la regla).
        result = subprocess.run(
            [sys.executable, "-m", "alembic", "downgrade", "055"],
            cwd=BACKEND_DIR,
            env={**os.environ, "DATABASE_URL": migration_db},
            capture_output=True,
            text=True,
            timeout=300,
        )
        assert result.returncode != 0
        assert "dos jornadas el mismo día" in result.stderr
    finally:
        await conn.close()
