"""Fase 3d: reportes por sucursal y de todas juntas, descargas con sucursal, pedidos del
catálogo con dónde recoger y el stock de cada sucursal (plan de sucursales §6.8 y §6.9).

Sin la función nada cambia: los reportes son de la sucursal de la sesión, las descargas
no tienen columna nueva y el catálogo no pide elegir sucursal (las 2 tiendas en
producción tienen una sola).
"""

import csv
from io import StringIO
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models.branch_model import BranchModel
from src.infrastructure.database.models.storefront_request_model import StorefrontRequestModel
from src.presentation.api.v1.branch_reads import CONSOLIDATED_OFF, OWNER_ONLY
from src.presentation.api.v1.public_storefront import PICKUP_GONE
from tests.integration.test_branch_operations_3a import _at, _open_day, _product, _sell
from tests.integration.test_branches_3b import _grant
from tests.integration.test_memberships import STORE_ID, _act_as, _other_branch, _primary, _user

API = "/api/v1"
SLUG = "tienda-sucursales"
PUBLIC = f"{API}/public/storefront/{SLUG}"
CUSTOMER = {"customer_name": "Juan Perez", "customer_phone": "70011122"}


@pytest.fixture(autouse=True)
def read_membership(monkeypatch):
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")


@pytest.fixture
def released(monkeypatch):
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)


async def _sales_in_two_branches(client, session) -> tuple[UUID, UUID]:
    """Principal vende 2 (Bs 10) y Centro 3 (Bs 15).

    Centro vende mientras Multi-sucursal está activa; después la función se quita (Fase
    4d: la sucursal queda en solo lectura y sus ventas siguen en los reportes), así cada
    prueba decide si la vuelve a dar."""
    from src.infrastructure.database.models import StoreFeatureModel

    principal, centro = await _primary(session), await _other_branch(session)
    released_before = settings.MULTI_BRANCH_RELEASED
    settings.MULTI_BRANCH_RELEASED = True
    grant = StoreFeatureModel(store_id=STORE_ID, feature="multi_branch", enabled=True, limit_value=3)
    session.add(grant)
    await session.commit()
    try:
        product = await _product(client, stock=10)
        await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 5}, headers=_at(centro))
        for branch, quantity in ((principal, 2), (centro, 3)):
            await _open_day(client, branch)
            sold = await _sell(client, product["id"], quantity, branch)
            assert sold.status_code == 201, sold.text
    finally:
        settings.MULTI_BRANCH_RELEASED = released_before
        await session.delete(grant)
        await session.commit()
    return principal, centro


def _rows(text: str) -> list[dict]:
    return list(csv.DictReader(StringIO(text)))


# --- Reportes ---------------------------------------------------------------------------------


async def test_reports_follow_the_session_branch_as_before(client, db_session):
    principal, centro = await _sales_in_two_branches(client, db_session)

    here = (await client.get(f"{API}/reports/sales", headers=_at(principal))).json()
    there = (await client.get(f"{API}/reports/sales", headers=_at(centro))).json()

    assert (here["total_sales"], here["sales_count"], here["by_branch"]) == ("10.00", 1, None)
    assert (there["total_sales"], there["sales_count"]) == ("15.00", 1)


async def test_the_owner_sees_all_branches_together_with_each_one(client, db_session, released):
    principal, centro = await _sales_in_two_branches(client, db_session)
    quiet = await _other_branch(db_session)  # activa, sin ventas: sale en 0
    await _other_branch(db_session, is_active=False)  # cerrada y sin ventas: no sale
    await _grant(db_session)

    report = await client.get(f"{API}/reports/sales", params={"branch": "all"}, headers=_at(centro))

    assert report.status_code == 200, report.text
    body = report.json()
    assert (body["total_sales"], body["sales_count"], body["items_count"]) == ("25.00", 2, 2)
    assert [(b["branch_id"], b["total_sales"], b["sales_count"]) for b in body["by_branch"]][0] == (
        str(principal),
        "10.00",
        1,
    )
    by_id = {b["branch_id"]: (float(b["total_sales"]), b["sales_count"]) for b in body["by_branch"]}
    assert by_id == {str(principal): (10, 1), str(centro): (15, 1), str(quiet): (0, 0)}
    # La petición siguiente vuelve a ser de su sucursal.
    assert (await client.get(f"{API}/reports/sales", headers=_at(centro))).json()["total_sales"] == "15.00"


async def test_all_branches_needs_the_feature_and_the_owner(client, db_session, released):
    await _sales_in_two_branches(client, db_session)

    off = await client.get(f"{API}/reports/sales", params={"branch": "all"})
    assert (off.status_code, off.json()["detail"]) == (403, CONSOLIDATED_OFF)
    assert (await client.get(f"{API}/reports/sales", params={"branch": "otra"})).status_code == 422

    await _grant(db_session)
    manager = await _user(db_session, role="manager")
    _act_as(manager)
    refused = await client.get(f"{API}/reports/sales", params={"branch": "all"})
    assert (refused.status_code, refused.json()["detail"]) == (403, OWNER_ONLY)
    assert (await client.get(f"{API}/exports/sales.csv", params={"branch": "all"})).status_code == 403


# --- Descargas -------------------------------------------------------------------------------


async def test_downloads_name_the_branch_only_for_all_branches(client, db_session, released):
    principal, centro = await _sales_in_two_branches(client, db_session)
    await _grant(db_session)
    names = {
        branch_id: name
        for branch_id, name in (await db_session.execute(select(BranchModel.id, BranchModel.name))).all()
    }

    one = await client.get(f"{API}/exports/sales.csv", headers=_at(principal))
    assert one.status_code == 200
    assert "branch" not in one.text.splitlines()[0].split(",")
    assert len(_rows(one.text)) == 1

    every = _rows((await client.get(f"{API}/exports/sales.csv", params={"branch": "all"})).text)
    assert sorted(row["branch"] for row in every) == sorted([names[principal], names[centro]])

    moves = _rows((await client.get(f"{API}/exports/stock-movements.csv", params={"branch": "all"})).text)
    assert {row["branch"] for row in moves} == {names[principal], names[centro]}
    cash = await client.get(f"{API}/exports/cash-movements.csv", params={"branch": "all"})
    assert cash.status_code == 200 and cash.text.splitlines()[0].endswith(",branch")


# --- Catálogo: dónde recoger -----------------------------------------------------------------


async def _catalog(client) -> None:
    response = await client.patch(f"{API}/store", json={"storefront_slug": SLUG, "storefront_enabled": True})
    assert response.status_code == 200, response.text


async def test_the_catalog_offers_pickup_branches_only_with_the_feature(client, db_session, released):
    await _catalog(client)
    assert (await client.get(PUBLIC)).json()["pickup_branches"] == []  # una sola sucursal

    principal, centro = await _primary(db_session), await _other_branch(db_session)
    await _other_branch(db_session, is_active=False)
    assert (await client.get(PUBLIC)).json()["pickup_branches"] == []  # sin la función

    await _grant(db_session)
    offered = (await client.get(PUBLIC)).json()["pickup_branches"]
    assert [b["id"] for b in offered] == [str(principal), str(centro)]


async def test_an_order_goes_to_the_chosen_branch_and_checks_its_stock(client, db_session, released):
    await _catalog(client)
    principal, centro = await _primary(db_session), await _other_branch(db_session)
    await _grant(db_session)
    product = await _product(client, stock=5)

    # Centro no tiene: el catálogo lo muestra agotado ahí y no acepta el pedido.
    seen = await client.get(f"{PUBLIC}/products/{product['id']}", params={"branch": str(centro)})
    assert seen.json()["available"] is False
    assert (await client.get(f"{PUBLIC}/products/{product['id']}")).json()["available"] is True
    order = {**CUSTOMER, "items": [{"product_id": product["id"], "quantity": 1}], "branch_id": str(centro)}
    assert (await client.post(f"{PUBLIC}/orders", json=order)).status_code == 409

    await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 2}, headers=_at(centro))
    placed = await client.post(f"{PUBLIC}/orders", json=order)
    assert placed.status_code == 201, placed.text
    without = await client.post(f"{PUBLIC}/orders", json={**order, "branch_id": None})
    assert without.status_code == 201

    saved = dict((await db_session.execute(select(StorefrontRequestModel.id, StorefrontRequestModel.branch_id))).all())
    assert saved == {UUID(placed.json()["id"]): centro, UUID(without.json()["id"]): principal}

    # Cada sucursal ve y atiende los suyos.
    listed_centro = (await client.get(f"{API}/storefront-requests", headers=_at(centro))).json()
    listed_principal = (await client.get(f"{API}/storefront-requests", headers=_at(principal))).json()
    assert [r["id"] for r in listed_centro["items"]] == [placed.json()["id"]]
    assert [r["id"] for r in listed_principal["items"]] == [without.json()["id"]]
    other = await client.patch(
        f"{API}/storefront-requests/{placed.json()['id']}/status", json={"status": "contacted"}, headers=_at(principal)
    )
    assert other.status_code == 404


async def test_an_order_for_a_branch_that_closed_is_refused(client, db_session, released):
    await _catalog(client)
    await _other_branch(db_session)
    closed = await _other_branch(db_session, is_active=False)
    await _grant(db_session)
    product = await _product(client, stock=5)

    for branch in (closed, uuid4()):
        refused = await client.post(
            f"{PUBLIC}/orders",
            json={**CUSTOMER, "items": [{"product_id": product["id"], "quantity": 1}], "branch_id": str(branch)},
        )
        assert (refused.status_code, refused.json()["detail"]) == (400, PICKUP_GONE)
    # Mirar con una sucursal que ya no está muestra la Principal (página vieja).
    assert (await client.get(f"{PUBLIC}/products/{product['id']}", params={"branch": str(closed)})).json()["available"]


# --- Stock por sucursal en el producto -------------------------------------------------------


async def test_the_owner_sees_the_stock_of_each_branch(client, db_session, released):
    principal, centro = await _primary(db_session), await _other_branch(db_session)
    await _grant(db_session)  # Fase 4d: Centro recibe stock solo con Multi-sucursal.
    await _other_branch(db_session, is_active=False)
    product = await _product(client, stock=5, min_stock=2)
    await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 3}, headers=_at(centro))

    stock = await client.get(f"{API}/branches/stock/{product['id']}")

    assert stock.status_code == 200, stock.text
    assert [(b["branch_id"], b["quantity"], b["min_stock"], b["is_primary"]) for b in stock.json()["items"]] == [
        (str(principal), 5, 2, True),
        (str(centro), 3, 2, False),
    ]
    assert (await client.get(f"{API}/branches/stock/{uuid4()}")).status_code == 404
    _act_as(await _user(db_session, store_id=STORE_ID))
    assert (await client.get(f"{API}/branches/stock/{product['id']}")).status_code == 403
