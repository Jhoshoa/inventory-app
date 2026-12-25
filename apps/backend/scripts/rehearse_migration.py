"""Ensayo de migraciones sobre una copia de producción (plan de sucursales §8.2).

Corre DENTRO del contenedor de ensayo que arma `scripts/rehearse-migration.sh` (en la raíz
del repo), contra una base restaurada desde un backup. Nunca contra producción: se niega a
correr si la base no es la del ensayo.

Pasos: foto de los datos → `alembic upgrade head` → foto → `alembic upgrade head` otra
vez (debe no hacer nada) → foto → compara. Sale con código 1 si algo no cuadra.

Qué compara (lo que una migración no debe cambiar):
- filas de cada tabla que ya existía (las tablas nuevas se permiten);
- filas por negocio en cada tabla con `store_id`;
- por negocio: stock total, stock mínimo, ventas y su total, caja, lotes, personas por rol.

Sucursales (desde la migración 056, `check_branches`): cada negocio con exactamente una
Principal, ninguna fila sin sucursal y ninguna con la sucursal de otro negocio.

Stock por sucursal (desde la migración 057, `check_product_stock`): la conciliación
(`stock_reconciliation.py`) da 0 en todo: cada producto con su fila en la Principal, con
el mismo stock y mínimo, y los lotes de cada sucursal sin superar su stock.

Membresías (desde la migración 058, `check_memberships`): la conciliación
(`membership_reconciliation.py`) da 0: cada persona con negocio tiene su membresía con el
mismo rol y estado, los cajeros tienen sucursal y cada negocio conserva un dueño activo.
"""

import asyncio
import json
import os
import subprocess
import sys
import time
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import inspect, text
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from src.infrastructure.database.membership_reconciliation import reconcile_memberships
from src.infrastructure.database.stock_reconciliation import reconcile_stock

# Totales por negocio: (nombre, tabla, columna que necesita, expresión). Se omiten si la
# tabla o la columna no existen (backups viejos).
STORE_TOTALS: list[tuple[str, str, str, str]] = [
    ("products", "products", "id", "COUNT(*)"),
    ("sales_total", "sales", "total", "COALESCE(SUM(total), 0)"),
    ("sales_voided", "sales", "voided_at", "COUNT(voided_at)"),
    ("cash_amount", "cash_movements", "amount", "COALESCE(SUM(amount), 0)"),
    ("batches_remaining", "product_batches", "quantity_remaining", "COALESCE(SUM(quantity_remaining), 0)"),
    ("branch_stock_sum", "product_stock", "quantity", "COALESCE(SUM(quantity), 0)"),
]


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _plain(value: Any) -> Any:
    """Números y ids como texto estable (Decimal, UUID) para comparar y guardar en JSON."""
    if value is None or isinstance(value, (int, str)):
        return value
    return str(value)


async def take_snapshot(conn: AsyncConnection) -> dict[str, Any]:
    tables: list[str] = await conn.run_sync(lambda sync: inspect(sync).get_table_names())
    columns: dict[str, set[str]] = {}
    for table in tables:
        cols = await conn.run_sync(lambda sync, t=table: inspect(sync).get_columns(t))
        columns[table] = {col["name"] for col in cols}

    snapshot: dict[str, Any] = {"alembic_version": None, "tables": {}, "per_store": {}, "store_totals": {}}
    if "alembic_version" in columns:
        snapshot["alembic_version"] = (await conn.execute(text("SELECT version_num FROM alembic_version"))).scalar()

    for table in sorted(tables):
        if table == "alembic_version":
            continue
        snapshot["tables"][table] = (await conn.execute(text(f"SELECT COUNT(*) FROM {_quote(table)}"))).scalar()
        if "store_id" in columns[table]:
            rows = await conn.execute(
                text(f"SELECT store_id, COUNT(*) FROM {_quote(table)} GROUP BY store_id")
            )
            snapshot["per_store"][table] = {str(store): count for store, count in rows}
        elif table == "users" and "memberships" in columns:
            # Fase 6c: `users.store_id` se borró; el negocio de cada cuenta es su membresía
            # más antigua (la que la 058 creó desde users.store_id).
            rows = await conn.execute(
                text(
                    "SELECT (SELECT m.store_id FROM memberships m WHERE m.user_id = u.id "
                    "ORDER BY m.created_at, m.store_id LIMIT 1) AS home, COUNT(*) FROM users u GROUP BY home"
                )
            )
            snapshot["per_store"][table] = {str(store): count for store, count in rows}

    totals: dict[str, dict[str, Any]] = {}
    for name, table, column, expression in STORE_TOTALS:
        if table not in columns or not {"store_id", column} <= columns[table]:
            continue
        rows = await conn.execute(text(f"SELECT store_id, {expression} FROM {_quote(table)} GROUP BY store_id"))
        for store, value in rows:
            totals.setdefault(str(store), {})[name] = _plain(value)
    # El stock de la Principal y las personas por rol, de donde estén: antes de la 057 en
    # products/users, desde la 6c solo en product_stock/memberships (Fase 6c: se borran
    # las columnas viejas y la foto tiene que seguir comparando lo mismo).
    if "product_stock" in columns:
        primary_sql = (
            "SELECT p.store_id, COALESCE(SUM(ps.quantity), 0), COALESCE(SUM(ps.min_stock), 0) FROM products p "
            "JOIN branches b ON b.store_id = p.store_id AND b.is_primary "
            "JOIN product_stock ps ON ps.product_id = p.id AND ps.branch_id = b.id GROUP BY p.store_id"
        )
    elif {"store_id", "stock", "min_stock"} <= columns.get("products", set()):
        primary_sql = (
            "SELECT store_id, COALESCE(SUM(COALESCE(stock, 0)), 0), COALESCE(SUM(COALESCE(min_stock, 1)), 0) "
            "FROM products GROUP BY store_id"
        )
    else:
        primary_sql = None
    if primary_sql:
        for store, stock, min_stock in await conn.execute(text(primary_sql)):
            totals.setdefault(str(store), {}).update(stock_sum=_plain(stock), min_stock_sum=_plain(min_stock))
    if "memberships" in columns:
        people_sql = "SELECT store_id, role, COUNT(*) FROM memberships GROUP BY store_id, role"
    elif {"store_id", "role"} <= columns.get("users", set()):
        people_sql = (
            "SELECT store_id, COALESCE(role, 'cashier'), COUNT(*) FROM users WHERE store_id IS NOT NULL "
            "GROUP BY store_id, COALESCE(role, 'cashier')"
        )
    else:
        people_sql = None
    if people_sql:
        for store, role, count in await conn.execute(text(people_sql)):
            totals.setdefault(str(store), {})[f"users_{role}"] = count
    snapshot["store_totals"] = {store: dict(sorted(values.items())) for store, values in sorted(totals.items())}
    if "branches" in columns:
        snapshot["branches"] = await _branch_snapshot(conn, columns)
    if "product_stock" in columns:
        snapshot["stock_reconciliation"] = await reconcile_stock(conn)
    if "membership_branches" in columns:
        snapshot["membership_reconciliation"] = await reconcile_memberships(conn)
    return snapshot


async def _branch_snapshot(conn: AsyncConnection, columns: dict[str, set[str]]) -> dict[str, Any]:
    per_store: dict[str, dict[str, int]] = {}
    rows = await conn.execute(
        text(
            "SELECT s.id, "
            "(SELECT COUNT(*) FROM branches b WHERE b.store_id = s.id AND b.is_primary), "
            "(SELECT COUNT(*) FROM branches b WHERE b.store_id = s.id AND b.is_active), "
            "(SELECT COUNT(*) FROM branches b WHERE b.store_id = s.id) "
            "FROM stores s"
        )
    )
    for store, primary, active, total in rows:
        per_store[str(store)] = {"primary": primary, "active": active, "total": total}

    scoped: dict[str, dict[str, int]] = {}
    for table in sorted(t for t, cols in columns.items() if {"store_id", "branch_id"} <= cols):
        q = _quote(table)
        scoped[table] = {
            "without_branch": (await conn.execute(text(f"SELECT COUNT(*) FROM {q} WHERE branch_id IS NULL"))).scalar(),
            "other_store_branch": (
                await conn.execute(
                    text(f"SELECT COUNT(*) FROM {q} t JOIN branches b ON b.id = t.branch_id WHERE b.store_id <> t.store_id")
                )
            ).scalar(),
            "outside_primary": (
                await conn.execute(
                    text(f"SELECT COUNT(*) FROM {q} t JOIN branches b ON b.id = t.branch_id WHERE NOT b.is_primary")
                )
            ).scalar(),
        }
    return {"per_store": dict(sorted(per_store.items())), "scoped": scoped}


def check_branches(snapshot: dict[str, Any]) -> list[str]:
    """Reglas de sucursales sobre una foto. Vacío = cuadra (o la base aún no tiene sucursales)."""
    branches = snapshot.get("branches")
    if branches is None:
        return []
    problems: list[str] = []
    for store, counts in branches["per_store"].items():
        if counts["primary"] != 1:
            problems.append(f"negocio {store}: {counts['primary']} sucursales Principal (debe ser 1)")
    for table, counts in branches["scoped"].items():
        if counts["without_branch"]:
            problems.append(f"{table}: {counts['without_branch']} filas sin sucursal")
        if counts["other_store_branch"]:
            problems.append(f"{table}: {counts['other_store_branch']} filas con la sucursal de otro negocio")
    return problems


def check_product_stock(snapshot: dict[str, Any]) -> list[str]:
    """Conciliación del stock sobre una foto. Vacío = cuadra (o la base aún no tiene product_stock)."""
    report = snapshot.get("stock_reconciliation")
    if report is None:
        return []
    problems = [
        f"stock: {name} en {check['count']} productos (p. ej. {', '.join(check['sample'][:3])})"
        for name, check in report["checks"].items()
        if check["count"]
    ]
    return problems


def check_memberships(snapshot: dict[str, Any]) -> list[str]:
    """Conciliación de membresías sobre una foto. Vacío = cuadra (o la base aún no las tiene)."""
    report = snapshot.get("membership_reconciliation")
    if report is None:
        return []
    return [
        f"membresías: {name} en {check['count']} casos (p. ej. {', '.join(check['sample'][:3])})"
        for name, check in report["checks"].items()
        if check["count"]
    ]


def compare_snapshots(before: dict[str, Any], after: dict[str, Any]) -> list[str]:
    """Lo que la migración cambió y no debía. Vacío = todo cuadra. Las tablas nuevas se permiten."""
    problems: list[str] = []
    for table, count in before["tables"].items():
        if table not in after["tables"]:
            problems.append(f"la tabla {table} desapareció")
        elif after["tables"][table] != count:
            problems.append(f"{table}: {count} filas antes, {after['tables'][table]} después")
    for table, stores in before["per_store"].items():
        now = after["per_store"].get(table)
        if now is None:
            if table in after["tables"]:
                problems.append(f"{table}: ya no tiene store_id")
            continue
        for store, count in stores.items():
            if now.get(store, 0) != count:
                problems.append(f"{table} del negocio {store}: {count} filas antes, {now.get(store, 0)} después")
    for store, values in before["store_totals"].items():
        now = after["store_totals"].get(store, {})
        for name, value in values.items():
            if now.get(name) != value:
                problems.append(f"negocio {store}, {name}: {value} antes, {now.get(name)} después")
    return problems


def assert_rehearsal_database(url: str) -> None:
    """Solo la base del ensayo (o una local): jamás producción por error."""
    host = urlsplit(url.replace("+asyncpg", "")).hostname or ""
    allowed = {"localhost", "127.0.0.1", os.environ.get("REHEARSAL_DB_HOST", "")} - {""}
    if host not in allowed:
        raise SystemExit(f"Me niego: {host!r} no es la base del ensayo (REHEARSAL_DB_HOST).")


async def _snapshot(url: str) -> dict[str, Any]:
    engine = create_async_engine(url)
    try:
        async with engine.connect() as conn:
            return await take_snapshot(conn)
    finally:
        await engine.dispose()


def _upgrade() -> float:
    started = time.monotonic()
    subprocess.run(["alembic", "upgrade", "head"], check=True)
    return round(time.monotonic() - started, 2)


def main() -> int:
    url = os.environ["DATABASE_URL"]
    assert_rehearsal_database(url)

    before = asyncio.run(_snapshot(url))
    first_seconds = _upgrade()
    after = asyncio.run(_snapshot(url))
    second_seconds = _upgrade()
    again = asyncio.run(_snapshot(url))

    problems = compare_snapshots(before, after) + check_branches(after) + check_product_stock(after) + check_memberships(after)
    if again != after:
        problems.append("la segunda corrida de la migración cambió datos (no es idempotente)")

    # Ensayo de la vuelta atrás (REHEARSAL_ROLLBACK_TO=<revisión>, p. ej. 068 para la 6c):
    # bajar la copia ya migrada, comparar con la foto de antes y volver a subir.
    rollback_to = os.environ.get("REHEARSAL_ROLLBACK_TO")
    rollback: dict[str, Any] | None = None
    if rollback_to:
        subprocess.run(["alembic", "downgrade", rollback_to], check=True)
        down = asyncio.run(_snapshot(url))
        rollback_problems = [f"vuelta atrás a {rollback_to}: {p}" for p in compare_snapshots(before, down)]
        rollback_problems += [f"vuelta atrás a {rollback_to}: {p}" for p in check_product_stock(down) + check_memberships(down)]
        _upgrade()
        up_again = asyncio.run(_snapshot(url))
        rollback_problems += [f"subir otra vez después de bajar: {p}" for p in compare_snapshots(after, up_again)]
        problems += rollback_problems
        rollback = {"to": rollback_to, "version": down["alembic_version"], "problems": rollback_problems}
    report = {
        "ok": not problems,
        "problems": problems,
        "from_version": before["alembic_version"],
        "to_version": after["alembic_version"],
        "migration_seconds": first_seconds,
        "second_run_seconds": second_seconds,
        "new_tables": sorted(set(after["tables"]) - set(before["tables"])),
        "stores": len(before["store_totals"]),
        "rollback": rollback,
        "before": before,
        "after": after,
    }
    print(json.dumps(report, ensure_ascii=False, indent=1, sort_keys=True))
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
