"""El dueño puede dejar que el Cajero anule ventas, con límites (store_permissions.py,
void_rights.py).

- Por defecto, apagado: el Cajero no anula (el 403 de siempre).
- Encendido (`cashier_permissions = ["sales.void_own"]`): solo sus propias ventas y solo
  mientras el día de caja en que se hicieron sigue abierto. Con motivo, como siempre.
- El Dueño anula como siempre (cualquier venta, también de días cerrados).
- Cada venta dice si quien la mira puede anularla (`can_void`): el botón y la API nunca
  se contradicen.
- El cierre del día y Reportes muestran cuántas ventas anuló cada persona y por cuánto.
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest

from src.application.use_cases.sales.void_rights import DAY_NOT_OPEN, NOT_OWN_SALE
from src.infrastructure.database.models import SaleModel, StoreBusinessDayModel
from src.main import app
from src.presentation import dependencies
from tests.people import person

OWNER_ID = dependencies.DEV_USER_ID
STORE_ID = dependencies.DEV_STORE_ID
GRANT = {"cashier_permissions": ["sales.void_own"]}


def _act_as(user_id) -> None:
    async def current_user():
        return {"id": user_id, "email": f"{user_id}@local.test"}

    app.dependency_overrides[dependencies.get_current_user] = current_user


@pytest.fixture
async def cashier_id(db_session) -> UUID:
    user_id = uuid4()
    db_session.add_all(
        person(
            id=user_id, email=f"{user_id.hex[:8]}@local.test", full_name="Ana Cajera",
            store_id=STORE_ID, role="cashier", is_active=True,
        )
    )
    await db_session.commit()
    return user_id


async def _product(client) -> dict:
    _act_as(OWNER_ID)
    response = await client.post("/api/v1/products", json={"name": f"Arroz {uuid4().hex[:5]}", "price": "10.00", "stock": 10})
    assert response.status_code == 201, response.text
    return response.json()


async def _open_day(client) -> None:
    _act_as(OWNER_ID)
    if (await client.get("/api/v1/store-day/current")).json()["status"] != "open":
        assert (await client.post("/api/v1/store-day/open")).status_code == 201


async def _sale(client, seller, product) -> dict:
    await _open_day(client)
    _act_as(seller)
    response = await client.post(
        "/api/v1/sales", json={"items": [{"product_id": product["id"], "quantity": 2}], "payment_method": "efectivo"}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def _grant(client, permissions=GRANT) -> None:
    _act_as(OWNER_ID)
    response = await client.patch("/api/v1/store", json=permissions)
    assert response.status_code == 200, response.text


async def _void(client, user, sale_id):
    _act_as(user)
    return await client.post(f"/api/v1/sales/{sale_id}/void", json={"reason": "El cliente cambió de producto"})


async def _can_void(client, user, sale_id) -> bool:
    _act_as(user)
    detail = (await client.get(f"/api/v1/sales/{sale_id}")).json()
    listed = {item["id"]: item["can_void"] for item in (await client.get("/api/v1/sales?status=all")).json()["items"]}
    assert listed[sale_id] == detail["can_void"], "la lista y el detalle tienen que decir lo mismo"
    return detail["can_void"]


# --- El ajuste ------------------------------------------------------------------------------


async def test_off_by_default_and_only_the_owner_turns_it_on(client, cashier_id):
    store = (await client.get("/api/v1/store")).json()
    assert store["cashier_permissions"] == []

    _act_as(cashier_id)
    assert (await client.patch("/api/v1/store", json=GRANT)).status_code == 403

    await _grant(client)
    assert (await client.get("/api/v1/store")).json()["cashier_permissions"] == ["sales.void_own"]
    # El cajero también lo ve (la web decide con esto qué explicarle).
    _act_as(cashier_id)
    assert (await client.get("/api/v1/store")).json()["cashier_permissions"] == ["sales.void_own"]

    await _grant(client, {"cashier_permissions": []})
    assert (await client.get("/api/v1/store")).json()["cashier_permissions"] == []


@pytest.mark.parametrize("bad", [["sales.void"], ["people.manage"], ["catalog.edit", "sales.void_own"], ["x"]])
async def test_only_limited_permissions_can_be_given(client, bad):
    response = await client.patch("/api/v1/store", json={"cashier_permissions": bad})
    assert response.status_code == 422
    assert (await client.get("/api/v1/store")).json()["cashier_permissions"] == []


async def test_saving_other_settings_keeps_the_choice(client):
    await _grant(client)
    assert (await client.patch("/api/v1/store", json={"name": "Otro nombre"})).status_code == 200
    assert (await client.get("/api/v1/store")).json()["cashier_permissions"] == ["sales.void_own"]


# --- Anular -----------------------------------------------------------------------------------


async def test_without_the_permission_the_cashier_cannot_void(client, cashier_id):
    sale = await _sale(client, cashier_id, await _product(client))
    assert await _can_void(client, cashier_id, sale["id"]) is False
    response = await _void(client, cashier_id, sale["id"])
    assert response.status_code == 403
    assert response.json()["detail"] == "Permiso requerido: owner"


async def test_the_cashier_voids_their_own_sale_of_the_open_day(client, db_session, cashier_id):
    product = await _product(client)
    sale = await _sale(client, cashier_id, product)
    await _grant(client)

    assert await _can_void(client, cashier_id, sale["id"]) is True
    response = await _void(client, cashier_id, sale["id"])
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["status"], body["voided_by_name"], body["can_void"]) == ("voided", "Ana Cajera", False)
    _act_as(OWNER_ID)
    assert (await client.get(f"/api/v1/products/{product['id']}")).json()["stock"] == 10

    # Otra vez: "ya fue anulada" (409), no un 403 confuso.
    assert (await _void(client, cashier_id, sale["id"])).status_code == 409


async def test_not_the_sales_of_someone_else(client, cashier_id):
    owner_sale = await _sale(client, OWNER_ID, await _product(client))
    await _grant(client)
    assert await _can_void(client, cashier_id, owner_sale["id"]) is False
    response = await _void(client, cashier_id, owner_sale["id"])
    assert response.status_code == 403
    assert response.json()["detail"] == NOT_OWN_SALE


async def test_not_after_the_day_is_closed(client, cashier_id):
    product = await _product(client)
    sale = await _sale(client, cashier_id, product)
    await _grant(client)
    _act_as(OWNER_ID)
    assert (await client.post("/api/v1/store-day/close", json={"counted_cash_amount": "20.00"})).status_code == 200

    assert await _can_void(client, cashier_id, sale["id"]) is False
    response = await _void(client, cashier_id, sale["id"])
    assert response.status_code == 403
    assert response.json()["detail"] == DAY_NOT_OPEN

    # Si el dueño reabre ese mismo día, vuelve a poder (el cierre se hará de nuevo).
    _act_as(OWNER_ID)
    assert (await client.post("/api/v1/store-day/reopen")).status_code == 200
    assert (await _void(client, cashier_id, sale["id"])).status_code == 200


async def test_not_a_sale_of_an_earlier_day(client, db_session, cashier_id):
    sale = await _sale(client, cashier_id, await _product(client))
    old_day = uuid4()
    db_session.add(
        StoreBusinessDayModel(
            id=old_day, store_id=STORE_ID, business_date=date.today() - timedelta(days=3), status="closed",
            opened_by_user_id=OWNER_ID, opened_at=datetime.now(UTC) - timedelta(days=3),
        )
    )
    await db_session.commit()
    model = await db_session.get(SaleModel, UUID(sale["id"]))
    model.business_day_id = old_day
    await db_session.commit()
    await _grant(client)

    response = await _void(client, cashier_id, sale["id"])
    assert response.status_code == 403
    assert response.json()["detail"] == DAY_NOT_OPEN


async def test_turning_it_off_takes_it_back(client, cashier_id):
    sale = await _sale(client, cashier_id, await _product(client))
    await _grant(client)
    await _grant(client, {"cashier_permissions": []})
    assert await _can_void(client, cashier_id, sale["id"]) is False
    assert (await _void(client, cashier_id, sale["id"])).status_code == 403


async def test_the_owner_still_voids_anything(client, cashier_id):
    sale = await _sale(client, cashier_id, await _product(client))
    _act_as(OWNER_ID)
    assert (await client.post("/api/v1/store-day/close", json={"counted_cash_amount": "20.00"})).status_code == 200
    assert await _can_void(client, OWNER_ID, sale["id"]) is True
    assert (await _void(client, OWNER_ID, sale["id"])).status_code == 200


async def test_an_offline_sale_of_the_cashier_counts_as_theirs(client, cashier_id):
    product = await _product(client)
    await _open_day(client)
    await _grant(client)
    _act_as(cashier_id)
    sale_id = str(uuid4())
    response = await client.post(
        "/api/v1/sync/push",
        json={
            "device_id": "tablet-caja",
            "changes": [
                {
                    "client_change_id": sale_id, "entity": "sale", "operation": "create", "entity_id": sale_id,
                    "client_created_at": datetime.now(UTC).isoformat(),
                    "payload": {"payment_method": "efectivo", "items": [{"product_id": product["id"], "quantity": 1}]},
                }
            ],
        },
    )
    assert response.json()["results"][0]["status"] == "accepted", response.text
    assert (await _void(client, cashier_id, sale_id)).status_code == 200


# --- Control del dueño: anuladas por persona --------------------------------------------------


async def test_closing_and_reports_show_voids_per_person(client, cashier_id):
    product = await _product(client)
    await _grant(client)
    mine = [await _sale(client, cashier_id, product) for _ in range(2)]
    owners = await _sale(client, OWNER_ID, product)
    for sale in mine:
        assert (await _void(client, cashier_id, sale["id"])).status_code == 200
    assert (await _void(client, OWNER_ID, owners["id"])).status_code == 200

    _act_as(OWNER_ID)
    preview = (await client.get("/api/v1/store-day/current/closing-preview")).json()
    expected = [
        {"name": "Ana Cajera", "count": 2, "total": "40.00", "user_id": str(cashier_id)},
        {"name": "Dev User", "count": 1, "total": "20.00", "user_id": str(OWNER_ID)},
    ]
    assert preview["voided_sales_count"] == 3
    assert preview["voids_by_person"] == expected

    assert (await client.post("/api/v1/store-day/close", json={"counted_cash_amount": "0.00"})).status_code == 200
    report = (await client.get("/api/v1/store-day/current/close-report")).json()
    assert report["voids_by_person"] == expected
    reports = (await client.get("/api/v1/store-day/reports")).json()["items"]
    assert reports[0]["voids_by_person"] == expected
    detail = (await client.get(f"/api/v1/store-day/reports/{report['business_day_id']}")).json()
    assert detail["voids_by_person"] == expected


async def test_a_day_without_voids_shows_an_empty_list(client):
    await _sale(client, OWNER_ID, await _product(client))
    _act_as(OWNER_ID)
    assert (await client.get("/api/v1/store-day/current/closing-preview")).json()["voids_by_person"] == []
