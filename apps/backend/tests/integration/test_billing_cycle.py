"""Ciclo de cobro automatico (PLAN.md §5 y §8): mora sin el admin, gracia con fecha
de fin guardada y extension de gracia por el admin, con motivo.
"""

from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest

from src.application.exceptions import ApplicationError, ConflictError
from src.application.use_cases.billing.extend_grace import ExtendGraceInput, ExtendGraceUseCase
from src.application.use_cases.billing.mark_past_due import MarkPastDueUseCase
from src.application.use_cases.trials.process_grace_period import ProcessGracePeriodUseCase
from src.config.settings import settings
from src.infrastructure.database.models import StoreModel
from src.infrastructure.database.repositories.billing_audit_log_repository import (
    BillingAuditLogRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation import dependencies
from tests.people import person

ADMIN_ID = UUID(int=555)


@pytest.fixture(autouse=True)
def _grace_days(monkeypatch):
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 7)
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)


async def _set_store(db_session, **values) -> StoreModel:
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    for key, value in values.items():
        setattr(store, key, value)
    await db_session.commit()
    return store


async def _store(db_session) -> StoreModel:
    db_session.expire_all()
    return await db_session.get(StoreModel, dependencies.DEV_STORE_ID)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


async def _mark_past_due(db_session, now=None) -> int:
    count = await MarkPastDueUseCase(StoreRepository(db_session), BillingAuditLogRepository(db_session)).execute(now)
    await db_session.commit()
    return count


# --- Mora automatica -------------------------------------------------------------


async def test_overdue_subscription_goes_past_due_with_grace_from_the_billing_date(db_session):
    billing_date = datetime.now(UTC) - timedelta(days=2)
    await _set_store(db_session, subscription_status="active", next_billing_date=billing_date)

    assert await _mark_past_due(db_session) == 1

    store = await _store(db_session)
    assert store.subscription_status == "past_due"
    assert store.access_status == "active"
    # La gracia corre desde la fecha de cobro, no desde que corrio el trabajo.
    assert _aware(store.grace_ends_at) == pytest.approx(billing_date + timedelta(days=7), abs=timedelta(seconds=1))
    history = await BillingAuditLogRepository(db_session).list_by_store(dependencies.DEV_STORE_ID)
    assert [entry.reason for entry in history] == ["payment_overdue"]


async def test_subscription_not_due_yet_is_left_alone(db_session):
    await _set_store(
        db_session, subscription_status="active", next_billing_date=datetime.now(UTC) + timedelta(days=1)
    )

    assert await _mark_past_due(db_session) == 0
    assert (await _store(db_session)).subscription_status == "active"


async def test_marking_past_due_twice_does_not_restart_the_grace(db_session):
    billing_date = datetime.now(UTC) - timedelta(days=2)
    await _set_store(db_session, subscription_status="active", next_billing_date=billing_date)
    await _mark_past_due(db_session)
    first_end = (await _store(db_session)).grace_ends_at

    assert await _mark_past_due(db_session) == 0
    assert (await _store(db_session)).grace_ends_at == first_end


async def test_past_due_is_not_automatic_while_the_switch_is_off(db_session, monkeypatch):
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", False)
    await _set_store(
        db_session, subscription_status="active", next_billing_date=datetime.now(UTC) - timedelta(days=30)
    )

    assert await _mark_past_due(db_session) == 0
    assert (await _store(db_session)).subscription_status == "active"


async def test_long_overdue_store_reaches_read_only_in_the_same_daily_run(db_session):
    # Vencio hace 10 dias (mas que la gracia): mora y luego consulta, en orden.
    await _set_store(
        db_session, subscription_status="active", next_billing_date=datetime.now(UTC) - timedelta(days=10)
    )

    await _mark_past_due(db_session)
    count = await ProcessGracePeriodUseCase(StoreRepository(db_session), BillingAuditLogRepository(db_session)).execute()
    await db_session.commit()

    store = await _store(db_session)
    assert count == 1
    assert store.subscription_status == "expired"
    assert store.access_status == "suspended"
    assert store.read_only_since is not None


# --- La gracia respeta grace_ends_at ---------------------------------------------


async def test_grace_job_respects_a_stored_grace_end_in_the_future(db_session):
    # Empezo hace 30 dias, pero el admin la extendio hasta pasado manana.
    await _set_store(
        db_session,
        subscription_status="past_due",
        grace_period_started_at=datetime.now(UTC) - timedelta(days=30),
        grace_ends_at=datetime.now(UTC) + timedelta(days=2),
    )

    count = await ProcessGracePeriodUseCase(StoreRepository(db_session)).execute()
    await db_session.commit()

    assert count == 0
    assert (await _store(db_session)).access_status == "active"


async def test_store_without_stored_grace_end_still_uses_the_configured_days(db_session):
    # Tiendas que entraron en mora antes de la columna: inicio + GRACE_PERIOD_DAYS.
    await _set_store(
        db_session,
        subscription_status="past_due",
        grace_period_started_at=datetime.now(UTC) - timedelta(days=8),
        grace_ends_at=None,
    )

    count = await ProcessGracePeriodUseCase(StoreRepository(db_session)).execute()
    await db_session.commit()

    assert count == 1


async def test_billing_status_reports_the_access_level_and_grace_end(client, db_session):
    grace_end = datetime.now(UTC) + timedelta(days=3)
    await _set_store(
        db_session,
        subscription_status="past_due",
        grace_period_started_at=datetime.now(UTC) - timedelta(days=4),
        grace_ends_at=grace_end,
    )

    data = (await client.get("/api/v1/billing/status")).json()

    assert data["access_level"] == "full"
    assert data["grace_days_remaining"] == 3
    assert datetime.fromisoformat(data["grace_ends_at"]) == pytest.approx(grace_end, abs=timedelta(seconds=1))
    assert data["read_only_since"] is None


# --- Extension de gracia por el admin --------------------------------------------


async def _extend(db_session, days=5, reason="error nuestro en el cobro"):
    result = await ExtendGraceUseCase(StoreRepository(db_session), BillingAuditLogRepository(db_session)).execute(
        ExtendGraceInput(
            store_id=dependencies.DEV_STORE_ID,
            days=days,
            reason=reason,
            admin_id=dependencies.DEV_USER_ID,
            admin_email="admin@platform.dev",
        )
    )
    await db_session.commit()
    return result


async def test_extending_grace_adds_days_after_the_current_grace_end(db_session):
    grace_end = datetime.now(UTC) + timedelta(days=2)
    await _set_store(
        db_session,
        subscription_status="past_due",
        grace_period_started_at=datetime.now(UTC) - timedelta(days=5),
        grace_ends_at=grace_end,
    )

    result = await _extend(db_session, days=5)

    assert result.grace_ends_at == pytest.approx(grace_end + timedelta(days=5), abs=timedelta(seconds=1))
    history = await BillingAuditLogRepository(db_session).list_by_store(dependencies.DEV_STORE_ID)
    assert history[0].reason == "error nuestro en el cobro"
    assert history[0].changed_by_email == "admin@platform.dev"


async def test_extending_grace_gives_a_read_only_store_full_access_back(db_session):
    await _set_store(
        db_session,
        subscription_status="expired",
        access_status="suspended",
        suspended_at=datetime.now(UTC) - timedelta(days=3),
        read_only_since=datetime.now(UTC) - timedelta(days=3),
    )

    result = await _extend(db_session, days=4)

    store = await _store(db_session)
    assert store.subscription_status == "past_due"
    assert store.access_status == "active"
    assert store.read_only_since is None
    assert result.grace_ends_at > datetime.now(UTC) + timedelta(days=3)
    entity = await StoreRepository(db_session).get_by_id(dependencies.DEV_STORE_ID)
    assert entity.access().is_full


async def test_extending_grace_rejects_archived_stores(db_session):
    await _set_store(
        db_session,
        subscription_status="expired",
        access_status="archived",
        archived_at=datetime.now(UTC) - timedelta(days=1),
    )

    with pytest.raises(ConflictError):
        await _extend(db_session)


@pytest.mark.parametrize("days", [0, 61])
async def test_extending_grace_rejects_out_of_range_days(db_session, days):
    with pytest.raises(ApplicationError):
        await _extend(db_session, days=days)


@asynccontextmanager
async def _as_platform_admin(db_session):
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

    from src.main import app

    previous = app.dependency_overrides[dependencies.get_current_user]

    async def override_current_user():
        return {"id": ADMIN_ID, "email": "admin@platform.dev", "store_id": dependencies.DEV_STORE_ID}

    app.dependency_overrides[dependencies.get_current_user] = override_current_user
    try:
        yield
    finally:
        app.dependency_overrides[dependencies.get_current_user] = previous


async def test_extend_grace_endpoint_requires_a_platform_admin(client):
    response = await client.post(
        f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/grace",
        json={"days": 3, "reason": "acuerdo con el cliente"},
    )

    assert response.status_code == 403


async def test_extend_grace_endpoint_requires_a_reason(client, db_session):
    async with _as_platform_admin(db_session):
        response = await client.post(
            f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/grace", json={"days": 3}
        )

    assert response.status_code == 422


async def test_extend_grace_endpoint_extends_and_audits(client, db_session):
    await _set_store(
        db_session,
        subscription_status="past_due",
        grace_period_started_at=datetime.now(UTC) - timedelta(days=6),
        grace_ends_at=datetime.now(UTC) + timedelta(days=1),
    )

    async with _as_platform_admin(db_session):
        response = await client.post(
            f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/grace",
            json={"days": 3, "reason": "acuerdo con el cliente"},
        )

    assert response.status_code == 200
    ends = datetime.fromisoformat(response.json()["grace_ends_at"])
    assert ends == pytest.approx(datetime.now(UTC) + timedelta(days=4), abs=timedelta(minutes=1))
