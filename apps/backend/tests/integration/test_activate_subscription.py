"""Reactivacion al pagar (PLAN.md §8): un solo caso de uso, idempotente por la
referencia del pago, con efecto inmediato y que aplica las ventas en espera.
"""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from src.application.exceptions import ConflictError
from src.application.use_cases.billing.activate_subscription import (
    ActivateSubscriptionInput,
    ActivateSubscriptionUseCase,
    add_months,
)
from src.config.settings import settings
from src.infrastructure.database.models import (
    BillingPaymentModel,
    HeldSyncChangeModel,
    StoreModel,
)
from src.infrastructure.database.repositories.billing_audit_log_repository import (
    BillingAuditLogRepository,
)
from src.infrastructure.database.repositories.billing_payment_repository import (
    BillingPaymentRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.sync_repository import SyncRepository
from src.presentation import dependencies
from tests.people import person

ADMIN_ID = UUID(int=555)


@pytest.fixture(autouse=True)
def read_only_mode(client, monkeypatch):
    # Depende de `client` (enciende DEBUG al crearse) para correr despues.
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 7)


async def _set_store(db_session, **values) -> None:
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    for key, value in values.items():
        setattr(store, key, value)
    await db_session.commit()


async def _store(db_session) -> StoreModel:
    db_session.expire_all()
    return await db_session.get(StoreModel, dependencies.DEV_STORE_ID)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


async def _activate(db_session, reference="TRX-1001", **overrides):
    data = ActivateSubscriptionInput(
        store_id=dependencies.DEV_STORE_ID,
        reference=reference,
        amount=Decimal("70.00"),
        recorded_by=dependencies.DEV_USER_ID,
        recorded_by_email="admin@platform.dev",
    )
    for key, value in overrides.items():
        setattr(data, key, value)
    result = await ActivateSubscriptionUseCase(
        StoreRepository(db_session),
        BillingAuditLogRepository(db_session),
        BillingPaymentRepository(db_session),
        SyncRepository(db_session),
    ).execute(data)
    await db_session.commit()
    return result


async def _read_only_since_days_ago(db_session, days: int) -> datetime:
    since = datetime.now(UTC) - timedelta(days=days)
    await _set_store(
        db_session,
        subscription_status="expired",
        access_status="suspended",
        is_active=False,
        suspended_at=since,
        read_only_since=since,
        next_billing_date=since - timedelta(days=7),
    )
    return since


async def test_paying_in_read_only_reactivates_and_starts_the_month_today(client, db_session):
    await _read_only_since_days_ago(db_session, 3)
    assert (await client.post("/api/v1/products", json={"name": "Antes", "price": "1.00", "stock": 1})).status_code == 402

    result = await _activate(db_session)

    store = await _store(db_session)
    assert result.already_applied is False
    assert store.subscription_status == "active"
    assert store.access_status == "active"
    assert store.is_active is True
    assert store.read_only_since is None
    assert store.suspended_at is None
    assert store.grace_ends_at is None
    expected = add_months(datetime.now(UTC), 1)
    assert _aware(store.next_billing_date) == pytest.approx(expected, abs=timedelta(minutes=1))
    # Efecto inmediato: la siguiente peticion ya puede escribir.
    assert (await client.post("/api/v1/products", json={"name": "Despues", "price": "1.00", "stock": 1})).status_code == 201


async def test_paying_inside_the_grace_keeps_the_usual_date(db_session):
    due = datetime.now(UTC) - timedelta(days=2)
    await _set_store(
        db_session,
        subscription_status="past_due",
        next_billing_date=due,
        grace_period_started_at=due,
        grace_ends_at=due + timedelta(days=7),
    )

    result = await _activate(db_session)

    assert result.next_billing_date == pytest.approx(add_months(due, 1), abs=timedelta(seconds=1))
    store = await _store(db_session)
    assert store.grace_period_started_at is None
    assert store.grace_ends_at is None


async def test_same_payment_twice_changes_nothing_the_second_time(db_session):
    await _read_only_since_days_ago(db_session, 3)
    first = await _activate(db_session, reference="TRX-77")

    second = await _activate(db_session, reference="  TRX-77 ")

    assert second.already_applied is True
    assert second.next_billing_date == first.next_billing_date
    payments = await db_session.scalar(select(func.count()).select_from(BillingPaymentModel))
    assert payments == 1
    history = await BillingAuditLogRepository(db_session).list_by_store(dependencies.DEV_STORE_ID)
    assert [entry.reason for entry in history].count("payment_confirmed") == 1


async def test_a_second_different_payment_adds_another_month(db_session):
    await _read_only_since_days_ago(db_session, 3)
    first = await _activate(db_session, reference="TRX-1")

    second = await _activate(db_session, reference="TRX-2")

    assert second.already_applied is False
    assert second.next_billing_date == pytest.approx(add_months(first.next_billing_date, 1), abs=timedelta(seconds=1))


async def test_payment_is_recorded_and_audited(db_session):
    await _read_only_since_days_ago(db_session, 3)

    await _activate(db_session, reference="QR-555", amount=Decimal("210.00"), months=3)

    payments = await BillingPaymentRepository(db_session).list_by_store(dependencies.DEV_STORE_ID)
    assert [(p.reference, p.amount, p.months, p.currency) for p in payments] == [
        ("QR-555", Decimal("210.00"), 3, "BOB")
    ]
    entry = (await BillingAuditLogRepository(db_session).list_by_store(dependencies.DEV_STORE_ID))[0]
    assert entry.reason == "payment_confirmed"
    assert entry.new_values["reference"] == "QR-555"
    assert entry.new_values["months"] == 3
    assert entry.old_values["access_level"] == "read_only"


async def test_an_archived_store_is_reactivated_too(db_session):
    await _set_store(
        db_session,
        subscription_status="expired",
        access_status="archived",
        is_active=False,
        archived_at=datetime.now(UTC) - timedelta(days=2),
        suspended_at=datetime.now(UTC) - timedelta(days=92),
    )

    await _activate(db_session)

    store = await _store(db_session)
    assert store.access_status == "active"
    assert store.archived_at is None
    entity = await StoreRepository(db_session).get_by_id(dependencies.DEV_STORE_ID)
    assert entity.access().is_full


async def test_a_blocked_store_is_not_unblocked_by_a_payment(db_session):
    await _set_store(db_session, access_status="blocked", is_active=False)

    with pytest.raises(ConflictError):
        await _activate(db_session)

    assert await db_session.scalar(select(func.count()).select_from(BillingPaymentModel)) == 0


async def test_held_offline_sales_are_applied_when_the_store_pays(client, db_session):
    product = await client.post("/api/v1/products", json={"name": "Agua", "price": "3.00", "stock": 10})
    product_id = product.json()["id"]
    assert (await client.post("/api/v1/store-day/open")).status_code == 201
    cutoff = datetime.now(UTC) - timedelta(hours=2)
    await _set_store(db_session, subscription_status="trial", trial_expires_at=cutoff)

    sale = {
        "client_change_id": "held-1",
        "entity": "sale",
        "operation": "create",
        "entity_id": str(uuid4()),
        "client_created_at": (cutoff + timedelta(hours=1)).isoformat(),
        "payload": {"payment_method": "efectivo", "items": [{"product_id": product_id, "quantity": 4}]},
    }
    response = await client.post("/api/v1/sync/push", json={"device_id": "cel-1", "changes": [sale]})
    assert response.json()["results"][0]["status"] == "held"

    result = await _activate(db_session)

    assert result.held_sales_applied == 1
    db_session.expire_all()
    held = (await db_session.execute(select(HeldSyncChangeModel))).scalar_one()
    assert held.status == "applied"
    assert (await client.get(f"/api/v1/products/{product_id}")).json()["stock"] == 6


async def test_record_payment_endpoint_requires_a_platform_admin(client):
    response = await client.post(
        f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/payments",
        json={"reference": "TRX-1", "amount": "70.00"},
    )

    assert response.status_code == 403


@pytest.mark.parametrize(
    "body",
    [
        {"amount": "70.00"},
        {"reference": "TRX-1", "amount": "0"},
        {"reference": "TRX-1", "amount": "70.00", "months": 13},
    ],
)
async def test_record_payment_endpoint_validates_the_body(client, db_session, body):
    await _platform_admin(db_session)
    from src.main import app

    previous = app.dependency_overrides[dependencies.get_current_user]
    app.dependency_overrides[dependencies.get_current_user] = _admin_override
    try:
        response = await client.post(f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/payments", json=body)
    finally:
        app.dependency_overrides[dependencies.get_current_user] = previous

    assert response.status_code == 422


async def _platform_admin(db_session) -> None:
    db_session.add_all(
        person(
            id=ADMIN_ID,
            email="admin@platform.dev",
            full_name="Admin",
            role="owner",
            store_id=dependencies.DEV_STORE_ID,
            is_active=True,
            platform_role="admin",
        )
    )
    await db_session.commit()


async def _admin_override():
    return {"id": ADMIN_ID, "email": "admin@platform.dev", "store_id": dependencies.DEV_STORE_ID}


async def test_record_payment_endpoint_reactivates_a_read_only_store_and_is_idempotent(client, db_session):
    await _platform_admin(db_session)
    await _read_only_since_days_ago(db_session, 5)
    from src.main import app

    previous = app.dependency_overrides[dependencies.get_current_user]
    app.dependency_overrides[dependencies.get_current_user] = _admin_override
    url = f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/payments"
    body = {"reference": "TRX-9", "amount": "70.00"}
    try:
        first = await client.post(url, json=body)
        second = await client.post(url, json=body)
    finally:
        app.dependency_overrides[dependencies.get_current_user] = previous

    assert first.status_code == 200, first.text
    assert first.json()["already_applied"] is False
    assert second.json()["already_applied"] is True
    assert second.json()["next_billing_date"] == first.json()["next_billing_date"]
    assert (await _store(db_session)).subscription_status == "active"
