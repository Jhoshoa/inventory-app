"""Anular el ultimo pago (PLAN.md §6.5): la tienda vuelve a como estaba, el
pago queda anulado (no se borra) y todo queda registrado."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models import BillingPaymentModel, StoreModel, UserModel
from src.main import app
from src.presentation import dependencies
from tests.people import person

STORE = dependencies.DEV_STORE_ID
ADMIN_ID = UUID(int=5151)
LONG_AGO = datetime.now(UTC) - timedelta(days=60)


@pytest.fixture(autouse=True)
def _switch_on(monkeypatch):
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 7)


async def _set_store(db_session, **values) -> None:
    store = await db_session.get(StoreModel, STORE)
    for key, value in values.items():
        setattr(store, key, value)
    await db_session.commit()


async def _store(db_session) -> StoreModel:
    db_session.expire_all()
    return await db_session.get(StoreModel, STORE)


def _aware(value):
    return value if value is None or value.tzinfo else value.replace(tzinfo=UTC)


async def _as(db_session, role="admin"):
    db_session.add_all(
        person(id=ADMIN_ID, email="admin@platform.dev", role="owner", store_id=STORE, is_active=True,
                  platform_role=role)
    )
    await db_session.commit()

    async def as_admin():
        return {"id": ADMIN_ID, "email": "admin@platform.dev", "store_id": STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_admin


async def _pay(client, reference, **extra):
    response = await client.post(
        f"/api/v1/platform/stores/{STORE}/payments",
        json={"reference": reference, "amount": "70.00", "months": 1, **extra},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def _payment_id(db_session, reference) -> UUID:
    result = await db_session.execute(select(BillingPaymentModel.id).where(BillingPaymentModel.reference == reference))
    return result.scalar_one()


async def test_voiding_puts_a_read_only_store_back_as_it_was(client, db_session):
    # En consulta: gracia vencida y corte guardado.
    await _set_store(db_session, subscription_status="past_due", next_billing_date=LONG_AGO,
                     grace_period_started_at=LONG_AGO, grace_ends_at=LONG_AGO + timedelta(days=7),
                     access_status="suspended", is_active=False, suspended_at=LONG_AGO, read_only_since=LONG_AGO)
    await _as(db_session)
    await _pay(client, "QR-500", method="qr", internal_note="pago parcial acordado")
    assert (await _store(db_session)).access_status == "active"

    payment_id = await _payment_id(db_session, "QR-500")
    response = await client.post(f"/api/v1/platform/payments/{payment_id}/void", json={"reason": "Tienda equivocada"})

    assert response.status_code == 200, response.text
    assert response.json()["subscription_status"] == "past_due"
    store = await _store(db_session)
    assert store.subscription_status == "past_due"
    assert store.access_status == "suspended"
    assert store.is_active is False
    assert _aware(store.next_billing_date) == pytest.approx(LONG_AGO, abs=timedelta(seconds=1))
    assert _aware(store.read_only_since) == pytest.approx(LONG_AGO, abs=timedelta(seconds=1))
    assert _aware(store.grace_ends_at) == pytest.approx(LONG_AGO + timedelta(days=7), abs=timedelta(seconds=1))

    db_session.expire_all()
    payment = await db_session.get(BillingPaymentModel, payment_id)
    assert payment.status == "voided"
    assert payment.void_reason == "Tienda equivocada"
    assert payment.voided_by == ADMIN_ID
    assert payment.method == "qr"
    assert payment.internal_note == "pago parcial acordado"

    log = (await client.get("/api/v1/platform/audit")).json()["items"]
    assert [e["action"] for e in log] == ["payment.voided", "payment.recorded"]
    assert log[0]["reason"] == "Tienda equivocada"
    assert log[1]["reason"] == "pago parcial acordado"


async def test_only_the_last_payment_can_be_voided_and_only_once(client, db_session):
    await _set_store(db_session, subscription_status="active", next_billing_date=datetime.now(UTC) + timedelta(days=3))
    await _as(db_session)
    await _pay(client, "QR-1")
    second = await _pay(client, "QR-2")
    first_id = await _payment_id(db_session, "QR-1")
    second_id = await _payment_id(db_session, "QR-2")

    old = await client.post(f"/api/v1/platform/payments/{first_id}/void", json={"reason": "error"})
    assert old.status_code == 409

    ok = await client.post(f"/api/v1/platform/payments/{second_id}/void", json={"reason": "duplicado"})
    assert ok.status_code == 200
    # Vuelve a la fecha que dejo el primer pago.
    restored = datetime.fromisoformat(ok.json()["next_billing_date"])
    assert restored < datetime.fromisoformat(second["next_billing_date"])

    twice = await client.post(f"/api/v1/platform/payments/{second_id}/void", json={"reason": "duplicado"})
    assert twice.status_code == 409

    # Ahora el ultimo confirmado es el primero: se puede anular.
    now_first = await client.post(f"/api/v1/platform/payments/{first_id}/void", json={"reason": "error"})
    assert now_first.status_code == 200


async def test_a_voided_reference_cannot_be_reused_silently(client, db_session):
    await _as(db_session)
    await _pay(client, "QR-7")
    payment_id = await _payment_id(db_session, "QR-7")
    await client.post(f"/api/v1/platform/payments/{payment_id}/void", json={"reason": "monto mal"})

    again = await client.post(
        f"/api/v1/platform/stores/{STORE}/payments", json={"reference": "QR-7", "amount": "70.00", "months": 1}
    )
    assert again.status_code == 409
    assert "QR-7-2" in again.json()["detail"]
    await _pay(client, "QR-7-2")


async def test_owner_sees_payment_voided_without_the_reason(client, db_session):
    await _as(db_session)
    await _pay(client, "QR-8")
    payment_id = await _payment_id(db_session, "QR-8")
    await client.post(f"/api/v1/platform/payments/{payment_id}/void", json={"reason": "cliente no pago de verdad"})

    async def as_owner():
        return {"id": dependencies.DEV_USER_ID, "email": "dev@local.dev", "store_id": STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_owner
    history = await client.get("/api/v1/billing/history")
    assert history.json()["items"][0]["kind"] == "payment_voided"
    assert "cliente no pago" not in history.text


async def test_support_cannot_void_and_unknown_payment_is_404(client, db_session):
    await _as(db_session, role="billing")
    await _pay(client, "QR-9")
    payment_id = await _payment_id(db_session, "QR-9")
    user = await db_session.get(UserModel, ADMIN_ID)
    user.platform_role = "support"
    await db_session.commit()

    assert (await client.post(f"/api/v1/platform/payments/{payment_id}/void", json={"reason": "x" * 5})).status_code == 403
    user.platform_role = "admin"
    await db_session.commit()
    missing = await client.post(f"/api/v1/platform/payments/{UUID(int=1)}/void", json={"reason": "x" * 5})
    assert missing.status_code == 404


async def test_invalid_method_is_rejected(client, db_session):
    await _as(db_session)
    response = await client.post(
        f"/api/v1/platform/stores/{STORE}/payments",
        json={"reference": "QR-10", "amount": "70.00", "months": 1, "method": "bitcoin"},
    )
    assert response.status_code == 422
