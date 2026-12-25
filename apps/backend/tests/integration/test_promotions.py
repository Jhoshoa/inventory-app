"""Promociones de punta a punta (Planes v2 §3.4)."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest

from src.infrastructure.database.models import StoreModel, UserModel
from src.main import app
from src.presentation import dependencies
from tests.people import person

STAFF, STAFF_STORE = UUID(int=8601), UUID(int=8600)
SOFIA, LUIS, SPECIAL, MULTI = UUID(int=8610), UUID(int=8611), UUID(int=8612), UUID(int=8613)
BO = ZoneInfo("America/La_Paz")


def today():
    return datetime.now(BO).date()


@pytest.fixture
async def world(db_session):
    soon = datetime.now(UTC) + timedelta(days=10)
    s = db_session
    s.add(StoreModel(id=STAFF_STORE, name="Tienda del admin", billing_exempt=True))
    s.add(StoreModel(id=SOFIA, name="Bazar Sofia", subscription_status="active", next_billing_date=soon))
    s.add(StoreModel(id=LUIS, name="Bazar Luis", subscription_status="active", next_billing_date=soon))
    s.add(StoreModel(id=SPECIAL, name="Bazar Acuerdo", subscription_status="active", next_billing_date=soon,
                     custom_price=Decimal("60.00"), custom_price_reason="acuerdo"))
    s.add(StoreModel(id=MULTI, name="Bazar Grande", subscription_status="active", plan_code="multi_branch"))
    await s.flush()
    s.add_all(person(id=STAFF, email="staff@platform.dev", role="owner", store_id=STAFF_STORE, is_active=True,
                    platform_role="admin"))
    await s.commit()

    async def as_staff():
        return {"id": STAFF, "email": "staff@platform.dev", "store_id": STAFF_STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_staff
    sent: list[str] = []

    class Alerts:
        async def send_platform_alert(self, *, to_email, title, lines) -> None:
            sent.append(title)

    app.dependency_overrides[dependencies.get_email_sender] = lambda: Alerts()
    return sent


def _create(client, **body):
    base = {"name": "Verano", "plan_code": "standard", "monthly_price": "50", "starts_on": str(today()),
            "ends_on": str(today() + timedelta(days=20)), "reason": "Campaña de verano"}
    return client.post("/api/v1/platform/promotions", json={**base, **body})


async def test_plan_wide_promotion_changes_prices_except_special(client, world):
    created = await _create(client)
    assert created.status_code == 201, created.text
    body = created.json()
    # No les cambia nada: precio especial o sin cobro.
    assert body["skipped_stores"] == ["Bazar Acuerdo", "Tienda del admin"]
    assert body["promotion"]["status"] == "active"
    listed = (await client.get("/api/v1/platform/stores", params={"limit": 200})).json()["items"]
    on_promo = {i["name"] for i in listed if i["price_source"] == "promotion"}
    assert {"Bazar Sofia", "Bazar Luis"} <= on_promo and not on_promo & {"Bazar Acuerdo", "Bazar Grande"}
    assert body["promotion"]["paying_stores"] == len(on_promo)

    detail = (await client.get(f"/api/v1/platform/stores/{SOFIA}")).json()
    assert (detail["monthly_amount"], detail["price_source"]) == ("50.00", "promotion")
    assert detail["promotion"]["name"] == "Verano"
    special = (await client.get(f"/api/v1/platform/stores/{SPECIAL}")).json()
    assert (special["monthly_amount"], special["price_source"]) == ("60.00", "custom")

    # 3 meses con la promo vigente solo el primero: 50 + 70 + 70.
    preview = (await client.get(f"/api/v1/platform/stores/{SOFIA}/payment-preview", params={"months": 3})).json()
    assert preview["suggested_amount"] == "190.00"
    assert preview["breakdown"] == {"promotion_name": "Verano", "promo_months": 1, "promo_price": "50.00",
                                    "regular_months": 2, "regular_price": "70.00"}
    assert world == ["Promoción nueva: Verano"]
    log = (await client.get("/api/v1/platform/audit", params={"action": "promotion.created"})).json()["items"]
    assert log[0]["after"]["monthly_price"] == "50.00"


async def test_store_promotion_and_cheapest_wins(client, world):
    await _create(client, monthly_price="55")
    chosen = await _create(client, name="Solo Luis", monthly_price="45", store_ids=[str(LUIS)])
    assert chosen.status_code == 201
    assert chosen.json()["promotion"]["store_names"] == ["Bazar Luis"]
    luis = (await client.get(f"/api/v1/platform/stores/{LUIS}")).json()
    sofia = (await client.get(f"/api/v1/platform/stores/{SOFIA}")).json()
    assert (luis["monthly_amount"], sofia["monthly_amount"]) == ("45.00", "55.00")
    # Una tienda de otro plan no puede elegirse.
    wrong = await _create(client, name="Mal", store_ids=[str(MULTI)])
    assert wrong.status_code == 400 and "Bazar Grande" in wrong.json()["detail"]


async def test_limits(client, world):
    assert (await _create(client, monthly_price="70")).status_code == 400  # igual al plan
    assert (await _create(client, monthly_price="0.5")).status_code == 400
    assert (await _create(client, starts_on=str(today() - timedelta(days=1)))).status_code == 400
    assert (await _create(client, ends_on=str(today() + timedelta(days=367)))).status_code == 400
    assert (await _create(client, ends_on=str(today() - timedelta(days=1)))).status_code == 400
    assert (await _create(client, plan_code="nope")).status_code == 404


async def test_scheduled_and_end_early(client, world):
    later = (await _create(client, name="Enero", starts_on=str(today() + timedelta(days=5)))).json()["promotion"]
    assert later["status"] == "scheduled" and later["paying_stores"] == 0
    assert (await client.get(f"/api/v1/platform/stores/{SOFIA}")).json()["price_source"] == "plan"

    now_promo = (await _create(client)).json()["promotion"]
    ended = await client.post(f"/api/v1/platform/promotions/{now_promo['id']}/end", json={"reason": "Se acabó el presupuesto"})
    assert ended.status_code == 200 and ended.json()["status"] == "ended"
    assert (await client.get(f"/api/v1/platform/stores/{SOFIA}")).json()["monthly_amount"] == "70.00"
    again = await client.post(f"/api/v1/platform/promotions/{now_promo['id']}/end", json={"reason": "otra vez"})
    assert again.status_code == 409
    items = (await client.get("/api/v1/platform/promotions")).json()["items"]
    assert [i["status"] for i in items] == ["scheduled", "ended"]
    assert "Promoción terminada: Verano" in world


async def test_support_cannot_create(client, world, db_session):
    user = await db_session.get(UserModel, STAFF)
    user.platform_role = "support"
    await db_session.commit()
    assert (await _create(client)).status_code == 403
    assert (await client.get("/api/v1/platform/promotions")).status_code == 200
