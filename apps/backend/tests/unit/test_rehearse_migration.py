"""Comparación del ensayo de migraciones (scripts/rehearse_migration.py)."""

import pytest

from scripts.rehearse_migration import (
    assert_rehearsal_database,
    check_branches,
    check_memberships,
    check_product_stock,
    compare_snapshots,
    take_snapshot,
)

BEFORE = {
    "alembic_version": "055",
    "tables": {"products": 3, "sales": 2},
    "per_store": {"products": {"s1": 2, "s2": 1}, "sales": {"s1": 2}},
    "store_totals": {"s1": {"stock_sum": 10, "sales_total": "25.00"}, "s2": {"stock_sum": 4}},
}


def _copy(**changes):
    import copy

    data = copy.deepcopy(BEFORE)
    for key, value in changes.items():
        data[key] = value
    return data


def test_same_data_and_new_tables_are_fine():
    after = _copy(alembic_version="056", tables={**BEFORE["tables"], "branches": 2},
                  per_store={**BEFORE["per_store"], "branches": {"s1": 1, "s2": 1}})
    assert compare_snapshots(BEFORE, after) == []


def test_lost_rows_tables_and_totals_are_reported():
    after = _copy(
        tables={"products": 2},
        per_store={"products": {"s1": 2}},
        store_totals={"s1": {"stock_sum": 9, "sales_total": "25.00"}, "s2": {"stock_sum": 4}},
    )
    problems = compare_snapshots(BEFORE, after)
    assert "products: 3 filas antes, 2 después" in problems
    assert "la tabla sales desapareció" in problems
    assert "products del negocio s2: 1 filas antes, 0 después" in problems
    assert "negocio s1, stock_sum: 10 antes, 9 después" in problems


@pytest.mark.parametrize("url", [
    "postgresql+asyncpg://postgres:x@db.example.com:5432/postgres",
    "postgresql+asyncpg://postgres:x@inventory-db:5432/postgres",
])
def test_refuses_any_database_that_is_not_the_rehearsal(url, monkeypatch):
    monkeypatch.setenv("REHEARSAL_DB_HOST", "inventory-rehearsal-123")
    with pytest.raises(SystemExit, match="Me niego"):
        assert_rehearsal_database(url)


def test_accepts_the_rehearsal_database(monkeypatch):
    monkeypatch.setenv("REHEARSAL_DB_HOST", "inventory-rehearsal-123")
    assert_rehearsal_database("postgresql+asyncpg://postgres:x@inventory-rehearsal-123:5432/postgres")
    assert_rehearsal_database("postgresql+asyncpg://postgres:x@localhost:5432/postgres")


async def test_snapshot_of_a_real_store(client, db_session):
    """Sobre la base de los tests (SQLite o Postgres): cuenta por negocio y suma el stock."""
    for name, stock in (("Pan", 5), ("Leche", 7)):
        assert (await client.post("/api/v1/products", json={"name": name, "price": "1.00", "stock": stock})).status_code == 201
    await db_session.commit()

    conn = await db_session.connection()
    snapshot = await take_snapshot(conn)

    store = next(iter(snapshot["per_store"]["products"]))
    assert snapshot["per_store"]["products"][store] == 2
    assert snapshot["store_totals"][store]["stock_sum"] == 12
    assert snapshot["store_totals"][store]["products"] == 2
    assert snapshot["store_totals"][store]["users_owner"] >= 1
    assert compare_snapshots(snapshot, await take_snapshot(conn)) == []
    # Sucursales: el negocio tiene su Principal y todo lo suyo está en ella.
    assert snapshot["branches"]["per_store"][store] == {"primary": 1, "active": 1, "total": 1}
    assert snapshot["branches"]["scoped"]["stock_movements"] == {
        "without_branch": 0,
        "other_store_branch": 0,
        "outside_primary": 0,
    }
    assert check_branches(snapshot) == []
    # Stock por sucursal (057): la conciliación da 0 y el total por sucursal es el de products.
    assert snapshot["store_totals"][store]["branch_stock_sum"] == 12
    assert snapshot["stock_reconciliation"]["problems"] == 0
    assert check_product_stock(snapshot) == []


def test_product_stock_rules_on_a_snapshot():
    assert check_product_stock({"tables": {}}) == []  # backup anterior a la 057
    clean = {"problems": 0, "checks": {"missing_primary_row": {"count": 0, "sample": []}}}
    snapshot = {
        "stock_reconciliation": {
            "problems": 2,
            "checks": {
                "missing_primary_row": {"count": 0, "sample": []},
                "different_from_primary": {"count": 2, "sample": ["p1", "p2"]},
            },
        },
        "store_totals": {"s1": {"stock_sum": 10, "branch_stock_sum": 9}, "s2": {"stock_sum": 4, "branch_stock_sum": 4}},
    }
    # Fase 6c: los totales de stock se comparan antes/después (compare_snapshots), no aquí.
    assert check_product_stock(snapshot) == ["stock: different_from_primary en 2 productos (p. ej. p1, p2)"]
    assert check_product_stock({"stock_reconciliation": clean, "store_totals": {"s1": {"stock_sum": 0}}}) == []


def test_membership_rules_on_a_snapshot():
    assert check_memberships({"tables": {}}) == []  # backup anterior a la 058
    clean = {"problems": 0, "checks": {"missing_membership": {"count": 0, "sample": []}}}
    assert check_memberships({"membership_reconciliation": clean}) == []
    broken = {
        "problems": 1,
        "checks": {
            "missing_membership": {"count": 0, "sample": []},
            "store_without_active_owner": {"count": 1, "sample": ["s1"]},
        },
    }
    assert check_memberships({"membership_reconciliation": broken}) == [
        "membresías: store_without_active_owner en 1 casos (p. ej. s1)"
    ]


def test_branch_rules_on_a_snapshot():
    assert check_branches({"tables": {}}) == []  # backup anterior a la 056
    snapshot = {
        "branches": {
            "per_store": {"s1": {"primary": 1, "active": 1, "total": 1}, "s2": {"primary": 0, "active": 0, "total": 0}},
            "scoped": {
                "sales": {"without_branch": 2, "other_store_branch": 0, "outside_primary": 0},
                "cash_movements": {"without_branch": 0, "other_store_branch": 1, "outside_primary": 1},
            },
        }
    }
    assert check_branches(snapshot) == [
        "negocio s2: 0 sucursales Principal (debe ser 1)",
        "sales: 2 filas sin sucursal",
        "cash_movements: 1 filas con la sucursal de otro negocio",
    ]
