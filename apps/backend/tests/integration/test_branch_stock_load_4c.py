"""Fase 4c: cargar el stock de una sucursal desde una planilla `codigo,cantidad`.

Suma en la sucursal de la petición, nunca crea productos, todo o nada; en los dos modos de
lectura del stock.
"""

from uuid import UUID

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models.stock_movement_model import StockMovementModel
from tests.integration.test_branch_operations_3a import _at, _product, _seen_stock
from tests.integration.test_memberships import _act_as, _other_branch, _primary, _user
from tests.integration.test_people_branches_3c import _manager_in
from tests.integration.test_stock_transfers_4a import _grant, released  # noqa: F401

API = "/api/v1"


@pytest.fixture(params=["legacy", "branch"], autouse=True)
def stock_source(request, monkeypatch):
    monkeypatch.setattr(settings, "STOCK_READ_SOURCE", request.param)
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")
    return request.param


async def _load(client, rows, *, branch=None, apply=False):
    body = {"rows": [{"line": i + 2, "code": code, "quantity": qty} for i, (code, qty) in enumerate(rows)], "apply": apply}
    return await client.post(f"{API}/stock-loads", json=body, headers=_at(branch))


async def test_without_the_feature_it_is_not_there(client, db_session):
    await _product(client, stock=1, sku="ARR-1")
    response = await _load(client, [("ARR-1", 3)])
    assert response.status_code == 403
    assert "Multi-sucursal" in response.json()["detail"]


async def test_preview_then_apply_adds_to_the_branch_only(client, db_session, released):  # noqa: F811
    await _grant(db_session)
    principal = await _primary(db_session)
    centro = await _other_branch(db_session)
    rice = await _product(client, stock=7, sku="ARR-1")
    milk = await _product(client, stock=2, qr_code="7770001")

    preview = await _load(client, [("ARR-1", 10), ("7770001", 5)], branch=centro)
    assert preview.status_code == 200, preview.text
    data = preview.json()
    assert (data["errors"], data["units"], data["applied"]) == (0, 15, False)
    assert [(r["product_name"], r["current"]) for r in data["rows"]] == [(rice["name"], 0), (milk["name"], 0)]
    # La vista previa no cambia nada.
    assert await _seen_stock(client, rice["id"], centro) == 0

    applied = await _load(client, [("ARR-1", 10), ("7770001", 5)], branch=centro, apply=True)
    assert applied.json()["applied"] is True
    assert await _seen_stock(client, rice["id"], centro) == 10
    assert await _seen_stock(client, milk["id"], centro) == 5
    # La Principal no cambia.
    assert await _seen_stock(client, rice["id"], principal) == 7
    movements = (
        await db_session.execute(
            select(StockMovementModel.branch_id, StockMovementModel.quantity_delta, StockMovementModel.reason).where(
                StockMovementModel.product_id == UUID(rice["id"]), StockMovementModel.movement_type == "stock_load"
            )
        )
    ).all()
    assert [tuple(m) for m in movements] == [(centro, 10, "Carga por CSV")]

    # Otra carga suma, no reemplaza.
    again = await _load(client, [("ARR-1", 3)], branch=centro, apply=True)
    assert again.json()["rows"][0]["current"] == 10
    assert await _seen_stock(client, rice["id"], centro) == 13


async def test_one_bad_row_loads_nothing(client, db_session, released):  # noqa: F811
    await _grant(db_session)
    centro = await _other_branch(db_session)
    rice = await _product(client, stock=0, sku="ARR-1")
    off = await _product(client, stock=0, sku="OFF-1")
    from src.infrastructure.database.models.product_model import ProductModel

    (await db_session.get(ProductModel, UUID(off["id"]))).is_active = False
    await db_session.commit()

    response = await _load(
        client,
        [("ARR-1", 4), ("NO-EXISTE", 1), ("ARR-1", 2), ("", 1), ("OFF-1", 1), ("ARR-1", None), ("ARR-1", 0)],
        branch=centro,
        apply=True,
    )

    data = response.json()
    assert data["applied"] is False
    errors = {row["line"]: row["error"] for row in data["rows"]}
    assert errors[2] is None
    assert "no crea productos" in errors[3]
    assert "fila 2" in errors[4]
    assert "Falta el código" in errors[5]
    assert "desactivado" in errors[6]
    assert "número entero" in errors[7]
    assert "de 1 a" in errors[8]
    assert data["errors"] == 6
    assert await _seen_stock(client, rice["id"], centro) == 0


async def test_a_code_of_two_products_is_an_error_not_a_guess(client, db_session, released):  # noqa: F811
    await _grant(db_session)
    await _product(client, stock=0, sku="X-1")
    await _product(client, stock=0, qr_code="X-1")

    data = (await _load(client, [("X-1", 1)], apply=True)).json()

    assert data["applied"] is False
    assert "más de un producto" in data["rows"][0]["error"]


async def test_a_manager_loads_their_branch_and_a_cashier_cannot(client, db_session, released):  # noqa: F811
    await _grant(db_session)
    centro = await _other_branch(db_session)
    rice = await _product(client, stock=0, sku="ARR-1")
    manager = await _manager_in(client, db_session, centro)
    cashier = await _user(db_session)

    _act_as(manager)
    assert (await _load(client, [("ARR-1", 6)], branch=centro, apply=True)).json()["applied"] is True
    _act_as(cashier)
    assert (await _load(client, [("ARR-1", 6)], apply=True)).status_code == 403

    from src.presentation import dependencies

    _act_as(dependencies.DEV_USER_ID)
    assert await _seen_stock(client, rice["id"], centro) == 6


async def test_the_principal_loads_too(client, db_session, released):  # noqa: F811
    await _grant(db_session)
    rice = await _product(client, stock=4, sku="ARR-1")

    data = (await _load(client, [("ARR-1", 6)], apply=True)).json()

    assert (data["applied"], data["rows"][0]["current"]) == (True, 4)
    assert await _seen_stock(client, rice["id"]) == 10


async def test_too_many_rows_is_refused(client, db_session, released):  # noqa: F811
    await _grant(db_session)
    response = await _load(client, [("A", 1)] * 1001)
    assert response.status_code == 422
