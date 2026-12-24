"""Fase 5b (plan de sucursales §14.12.4 y §14.12.5): cada mes pagado queda como un cargo con
sus líneas, el saldo es pagado − cargado, y un cambio de plan a mitad de período puede valer
desde el próximo período, cobrar la diferencia por días o probarse."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select, update

from src.config.settings import settings
from src.infrastructure.database.models import BillingChargeModel, BillingPaymentModel, StoreFeatureModel, StoreModel
from src.main import app
from src.presentation import dependencies
from tests.integration.test_billing_5a import _staff
from tests.integration.test_memberships import STORE_ID, _other_branch

API = "/api/v1"


@pytest.fixture(autouse=True)
def released(monkeypatch):
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")


async def _active(session, code="standard", days_left=10):
    await session.execute(
        update(StoreModel)
        .where(StoreModel.id == STORE_ID)
        .values(plan_code=code, subscription_status="active", next_billing_date=datetime.now(UTC) + timedelta(days=days_left))
    )
    await session.commit()


async def _as_staff(session):
    owner = app.dependency_overrides[dependencies.get_current_user]
    await _staff(session)
    return owner


def _as(override):
    app.dependency_overrides[dependencies.get_current_user] = override


async def _pay(client, reference, amount, months=1):
    response = await client.post(
        f"{API}/platform/stores/{STORE_ID}/payments",
        json={"reference": reference, "amount": amount, "months": months, "method": "qr"},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_each_paid_month_becomes_a_charge_with_its_lines(client, db_session):
    await _active(db_session, "multi_branch")
    await _other_branch(db_session)
    await _as_staff(db_session)

    await _pay(client, "QR-5B-1", "250.00", months=2)

    account = (await client.get(f"{API}/platform/stores/{STORE_ID}/account")).json()
    assert Decimal(account["balance"]) == 0
    months = [c for c in account["charges"] if c["kind"] == "period"]
    assert len(months) == 2 and {c["status"] for c in months} == {"paid"}
    assert [(ln["concept"], ln["quantity"], Decimal(ln["amount"])) for ln in months[0]["lines"]] == [
        ("Plan Multi-sucursal", 1, Decimal("100.00")),
        ("Sucursales extra", 1, Decimal("25.00")),
    ]
    assert months[0]["concept"].startswith("Mes del ")
    payment = (await db_session.execute(select(BillingPaymentModel).where(BillingPaymentModel.reference == "QR-5B-1"))).scalar_one()
    assert payment.in_ledger is True


async def test_paying_less_shows_what_is_owed_and_the_next_suggestion_includes_it(client, db_session):
    await _active(db_session)
    await _as_staff(db_session)

    await _pay(client, "QR-5B-2", "50.00")

    account = (await client.get(f"{API}/platform/stores/{STORE_ID}/account")).json()
    assert (Decimal(account["balance"]), Decimal(account["owed"])) == (Decimal("-20.00"), Decimal("20.00"))
    preview = (await client.get(f"{API}/platform/stores/{STORE_ID}/payment-preview", params={"months": 1})).json()
    assert (Decimal(preview["months_amount"]), Decimal(preview["suggested_amount"])) == (Decimal("70.00"), Decimal("90.00"))


async def test_voiding_a_payment_voids_its_months(client, db_session):
    await _active(db_session)
    await _as_staff(db_session)
    await _pay(client, "QR-5B-3", "70.00")
    payment = (await db_session.execute(select(BillingPaymentModel).where(BillingPaymentModel.reference == "QR-5B-3"))).scalar_one()

    response = await client.post(f"{API}/platform/payments/{payment.id}/void", json={"reason": "Pago duplicado"})

    assert response.status_code == 200, response.text
    account = (await client.get(f"{API}/platform/stores/{STORE_ID}/account")).json()
    assert Decimal(account["balance"]) == 0 and {c["status"] for c in account["charges"]} == {"void"}


async def test_payments_from_before_5b_do_not_count(client, db_session):
    await _active(db_session)
    await _as_staff(db_session)
    await _pay(client, "QR-5B-OLD", "70.00")
    await db_session.execute(update(BillingPaymentModel).values(in_ledger=False))
    await db_session.execute(update(BillingChargeModel).values(status="void"))
    await db_session.commit()

    account = (await client.get(f"{API}/platform/stores/{STORE_ID}/account")).json()
    assert (Decimal(account["balance"]), Decimal(account["paid"])) == (0, 0)


async def test_the_preview_shows_the_exact_proportional_amount(client, db_session):
    await _active(db_session, "standard", days_left=10)
    await _as_staff(db_session)

    preview = (await client.get(f"{API}/platform/stores/{STORE_ID}/plan-preview", params={"plan_code": "multi_branch"})).json()

    p = preview["proration"]
    assert (Decimal(preview["current_amount"]), Decimal(preview["new_amount"])) == (Decimal("70.00"), Decimal("100.00"))
    expected = (Decimal("30") * p["days_left"] / p["period_days"]).quantize(Decimal("0.01"))
    assert Decimal(p["amount"]) == expected and p["days_left"] in (10, 11)
    assert "multi_branch" in preview["trial_features"]


async def test_a_prorated_change_creates_the_charge_once(client, db_session):
    await _active(db_session, "standard", days_left=10)
    await _as_staff(db_session)
    preview = (await client.get(f"{API}/platform/stores/{STORE_ID}/plan-preview", params={"plan_code": "multi_branch"})).json()

    body = {"plan_code": "multi_branch", "change_mode": "prorated", "reason": "Pidió sucursales"}
    first = await client.patch(f"{API}/platform/stores/{STORE_ID}/plan", json=body)
    again = await client.patch(f"{API}/platform/stores/{STORE_ID}/plan", json=body)

    assert first.status_code == 200, first.text
    assert Decimal(first.json()["charge_amount"]) == Decimal(preview["proration"]["amount"])
    assert again.status_code == 400  # ya está en ese plan: nada que prorratear
    charges = (await db_session.execute(select(BillingChargeModel).where(BillingChargeModel.kind == "adjustment"))).scalars().all()
    assert len(charges) == 1 and charges[0].concept == "Cambio al plan Multi-sucursal"


async def test_there_is_nothing_to_prorate_during_the_trial_or_when_going_down(client, db_session):
    await _as_staff(db_session)  # la tienda de prueba sigue en prueba
    trial = (await client.get(f"{API}/platform/stores/{STORE_ID}/plan-preview", params={"plan_code": "multi_branch"})).json()
    assert trial["proration"] is None and "prueba" in trial["prorate_blocked"]

    await _active(db_session, "multi_branch")
    down = await client.patch(
        f"{API}/platform/stores/{STORE_ID}/plan", json={"plan_code": "standard", "change_mode": "prorated", "reason": "Baja"}
    )
    assert down.status_code == 409 and "no cuesta más" in down.json()["detail"]


async def test_next_period_changes_the_plan_without_a_charge(client, db_session):
    await _active(db_session)
    await _as_staff(db_session)
    response = await client.patch(
        f"{API}/platform/stores/{STORE_ID}/plan", json={"plan_code": "multi_branch", "reason": "Desde el próximo cobro"}
    )
    assert response.status_code == 200 and response.json()["charge_id"] is None
    assert (await db_session.execute(select(BillingChargeModel))).scalars().all() == []


async def test_a_trial_turns_the_features_on_until_a_date_and_keeps_the_plan(client, db_session):
    await _active(db_session)
    await _as_staff(db_session)

    response = await client.patch(
        f"{API}/platform/stores/{STORE_ID}/plan",
        json={"plan_code": "multi_branch", "change_mode": "trial", "trial_days": 15, "reason": "Quiere probar"},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["plan_code"] == "standard" and "multi_branch" in body["trial_features"]
    rows = (await db_session.execute(select(StoreFeatureModel).where(StoreFeatureModel.store_id == STORE_ID))).scalars().all()
    assert {r.feature for r in rows} == set(body["trial_features"])
    row = next(r for r in rows if r.feature == "multi_branch")
    expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=UTC)
    assert row.enabled and row.limit_value == 5 and timedelta(days=14) < expires - datetime.now(UTC) <= timedelta(days=15)


async def test_a_manual_charge_is_idempotent_and_can_be_voided(client, db_session):
    await _active(db_session)
    await _as_staff(db_session)
    body = {"concept": "Sucursal Centro (días)", "monthly_amount": "25.00", "reason": "Abrió Centro", "idempotency_key": "k-5b-centro"}

    first = await client.post(f"{API}/platform/stores/{STORE_ID}/charges", json=body)
    again = await client.post(f"{API}/platform/stores/{STORE_ID}/charges", json=body)

    assert first.status_code == 201 and again.status_code == 201
    assert first.json()["created"] is True and again.json()["created"] is False
    assert first.json()["charge"]["id"] == again.json()["charge"]["id"]
    assert "÷" in first.json()["charge"]["lines"][0]["concept"]

    voided = await client.post(f"{API}/platform/charges/{first.json()['charge']['id']}/void", json={"reason": "Error"})
    assert voided.status_code == 200 and voided.json()["status"] == "void"
    twice = await client.post(f"{API}/platform/charges/{first.json()['charge']['id']}/void", json={"reason": "Error"})
    assert twice.status_code == 409


async def test_the_owner_sees_the_balance_and_what_is_pending(client, db_session):
    await _active(db_session)
    owner = await _as_staff(db_session)
    await client.post(
        f"{API}/platform/stores/{STORE_ID}/charges",
        json={"concept": "Ajuste de diciembre", "amount": "12.50", "reason": "Acordado", "idempotency_key": "k-5b-owner"},
    )
    _as(owner)

    status = (await client.get(f"{API}/billing/status")).json()

    assert status["balance"] == "-12.50"
    assert [(c["concept"], c["remaining"]) for c in status["pending_charges"]] == [("Ajuste de diciembre", "12.50")]


async def test_only_billing_staff_can_create_charges(client, db_session):
    await _active(db_session)
    response = await client.post(
        f"{API}/platform/stores/{STORE_ID}/charges",
        json={"concept": "Intento", "amount": "10", "reason": "x" * 3, "idempotency_key": "k-5b-forbid"},
    )
    assert response.status_code in (401, 403)


async def test_the_promotion_of_the_current_plan_does_not_lower_the_new_plan(client, db_session):
    from src.infrastructure.database.models.promotion_model import PromotionModel

    now = datetime.now(UTC)
    db_session.add(PromotionModel(name="Lanzamiento", plan_code="standard", monthly_price=Decimal("50.00"),
                                  starts_at=now - timedelta(days=1), ends_at=now + timedelta(days=30),
                                  reason="Prueba", created_by_email="a@b.c"))
    await _active(db_session, "standard", days_left=10)
    await _as_staff(db_session)

    preview = (await client.get(f"{API}/platform/stores/{STORE_ID}/plan-preview", params={"plan_code": "multi_branch"})).json()

    # Hoy paga la promo de Estándar (50); Multi-sucursal no tiene promo: 100.
    assert (Decimal(preview["current_amount"]), Decimal(preview["new_amount"])) == (Decimal("50.00"), Decimal("100.00"))
    assert Decimal(preview["proration"]["monthly_difference"]) == Decimal("50.00")
