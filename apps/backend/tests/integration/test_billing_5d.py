"""Fase 5d (plan de sucursales §14.12.2 y §14.12.9): una función puede venderse como
complemento con su precio al mes. Se cobra solo si el admin marca la fila de la tienda como
cobrada; las pruebas siguen gratis y lo que el plan ya trae no se cobra aparte."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select, update

from src.config.settings import settings
from src.infrastructure.database.models import BillingChargeModel, StoreFeatureModel, StoreModel
from tests.integration.test_billing_5a import _lines, _staff
from tests.integration.test_billing_5b import _active, _as, _as_staff, _pay
from tests.integration.test_memberships import STORE_ID

API = "/api/v1"
ADDON = "consolidated_reports"


@pytest.fixture(autouse=True)
def released(monkeypatch):
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")


async def _price(client, amount):
    response = await client.put(
        f"{API}/platform/features/{ADDON}/price", json={"monthly_price": amount, "reason": "Precio de lanzamiento"}
    )
    assert response.status_code == 200, response.text
    return response.json()


async def _grant(client, **extra):
    body = {"mode": "on", "reason": "Lo pidió el dueño", **extra}
    return await client.put(f"{API}/platform/stores/{STORE_ID}/features/{ADDON}", json=body)


async def test_a_priced_feature_is_only_charged_when_marked(client, db_session):
    await _active(db_session)
    await _as_staff(db_session)
    await _price(client, "20.00")
    catalog = (await client.get(f"{API}/platform/features")).json()["items"]
    assert next(i for i in catalog if i["key"] == ADDON)["addon_price"] == "20.00"

    # Encendida sin marcar (regalo o prueba): no cambia el monto.
    assert (await _grant(client)).status_code == 200
    detail = (await client.get(f"{API}/platform/stores/{STORE_ID}")).json()
    assert _lines(detail) == [("Plan Estándar", 1, "70.00")]

    response = await _grant(client, charged=True)
    assert response.status_code == 200, response.text
    assert response.json()["feature"]["charged"] is True
    detail = (await client.get(f"{API}/platform/stores/{STORE_ID}")).json()
    assert _lines(detail) == [("Plan Estándar", 1, "70.00"), ("Complemento Reportes consolidados", 1, "20.00")]
    assert Decimal(detail["monthly_amount"]) == Decimal("90.00")


async def test_the_owner_sees_it_and_the_paid_month_keeps_the_line(client, db_session):
    owner = await _as_staff(db_session)
    await _active(db_session)
    await _price(client, "20.00")
    await _grant(client, charged=True)

    await _pay(client, "QR-5D-1", "90.00")
    charge = (
        await db_session.execute(select(BillingChargeModel).where(BillingChargeModel.store_id == STORE_ID))
    ).scalar_one()
    assert charge.amount == Decimal("90.00")

    _as(owner)
    status = (await client.get(f"{API}/billing/status")).json()
    assert status["monthly_amount"] == "90.00"
    assert ("Complemento Reportes consolidados", 1, "20.00") in _lines(status)


async def test_a_trial_or_an_expired_or_unpriced_feature_is_free(client, db_session):
    await _active(db_session)
    await _as_staff(db_session)

    # Sin precio en el catálogo: no se puede marcar.
    response = await _grant(client, charged=True)
    assert response.status_code == 400 and "precio" in response.json()["detail"]

    await _price(client, "20.00")
    # Prueba con fecha de fin y sin marcar: gratis.
    trial_end = (datetime.now(UTC) + timedelta(days=10)).isoformat()
    assert (await _grant(client, expires_at=trial_end)).status_code == 200
    detail = (await client.get(f"{API}/platform/stores/{STORE_ID}")).json()
    assert Decimal(detail["monthly_amount"]) == Decimal("70.00")

    # Marcada pero ya vencida: tampoco.
    await _grant(client, charged=True)
    await db_session.execute(
        update(StoreFeatureModel)
        .where(StoreFeatureModel.store_id == STORE_ID)
        .values(expires_at=datetime.now(UTC) - timedelta(minutes=1))
    )
    await db_session.commit()
    detail = (await client.get(f"{API}/platform/stores/{STORE_ID}")).json()
    assert Decimal(detail["monthly_amount"]) == Decimal("70.00")


async def test_what_the_plan_includes_is_not_charged_twice(client, db_session):
    await _active(db_session, "multi_branch")
    await _as_staff(db_session)
    await _price(client, "20.00")

    response = await _grant(client, charged=True)

    assert response.status_code == 400 and "ya incluye" in response.json()["detail"]


async def test_a_custom_price_store_is_not_charged_add_ons(client, db_session):
    await _active(db_session)
    await db_session.execute(update(StoreModel).where(StoreModel.id == STORE_ID).values(custom_price=Decimal("50.00")))
    await db_session.commit()
    await _as_staff(db_session)
    await _price(client, "20.00")

    response = await _grant(client, charged=True)

    assert response.status_code == 400 and "precio especial" in response.json()["detail"]


async def test_removing_the_price_stops_charging_it(client, db_session):
    await _active(db_session)
    await _as_staff(db_session)
    await _price(client, "20.00")
    await _grant(client, charged=True)

    result = await _price(client, None)

    assert result["changed"] is True
    detail = (await client.get(f"{API}/platform/stores/{STORE_ID}")).json()
    assert Decimal(detail["monthly_amount"]) == Decimal("70.00")


async def test_prorating_charges_the_days_left_once(client, db_session):
    await _active(db_session, days_left=10)
    await _as_staff(db_session)
    await _price(client, "20.00")

    first = await _grant(client, charged=True, prorate_now=True)
    again = await _grant(client, charged=True, prorate_now=True, reason="Mismo complemento")

    assert first.status_code == 200, first.text
    amount = Decimal(first.json()["charge_amount"])
    assert Decimal("5.00") < amount < Decimal("8.00")  # 20 × ~10 ÷ 28–31 días
    assert again.json()["charge_amount"] is None
    charges = (
        await db_session.execute(select(BillingChargeModel).where(BillingChargeModel.store_id == STORE_ID))
    ).scalars().all()
    assert [c.amount for c in charges] == [amount]
    account = (await client.get(f"{API}/platform/stores/{STORE_ID}/account")).json()
    assert Decimal(account["owed"]) == amount


async def test_prorating_without_a_paid_period_changes_nothing(client, db_session):
    await db_session.execute(
        update(StoreModel).where(StoreModel.id == STORE_ID).values(subscription_status="trial", next_billing_date=None)
    )
    await db_session.commit()
    await _as_staff(db_session)
    await _price(client, "20.00")

    response = await _grant(client, charged=True, prorate_now=True)

    assert response.status_code == 409
    rows = (await db_session.execute(select(StoreFeatureModel).where(StoreFeatureModel.store_id == STORE_ID))).all()
    assert rows == []


async def test_only_plan_managers_set_prices(client, db_session):
    await _staff(db_session)
    response = await client.put(f"{API}/platform/features/nope/price", json={"monthly_price": "5", "reason": "Prueba"})
    assert response.status_code == 404
