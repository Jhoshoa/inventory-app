"""Tiendas exentas de cobro (PLAN.md §7): reemplazan la fecha 2099.

La regla de acceso las trata como al dia; la mora, la gracia, la prueba, el
archivo y los correos las ignoran; no se les registran pagos.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest

from src.application.use_cases.billing.billing_notices import BillingNotifier, SendBillingNoticesUseCase
from src.application.use_cases.billing.mark_past_due import MarkPastDueUseCase
from src.application.use_cases.trials.archive_stores import ArchiveStoresUseCase
from src.application.use_cases.trials.expire_trials import ExpireTrialsUseCase
from src.application.use_cases.trials.process_grace_period import ProcessGracePeriodUseCase
from src.config.settings import settings
from src.domain.entities.store import Store
from src.domain.entities.store_access import AccessLevel
from src.infrastructure.database.models import StoreModel
from src.infrastructure.database.repositories.billing_audit_log_repository import BillingAuditLogRepository
from src.infrastructure.database.repositories.billing_notification_repository import (
    BillingNotificationRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.main import app
from src.presentation import dependencies
from tests.integration.test_billing_notices import RecordingSender
from tests.people import person

STORE = dependencies.DEV_STORE_ID
ADMIN_ID = UUID(int=4242)
LONG_AGO = datetime.now(UTC) - timedelta(days=200)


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


async def _as_admin(db_session, role="admin"):
    db_session.add_all(
        person(id=ADMIN_ID, email="admin@platform.dev", role="owner", store_id=STORE, is_active=True,
                  platform_role=role)
    )
    await db_session.commit()
    previous = app.dependency_overrides[dependencies.get_current_user]

    async def as_admin():
        return {"id": ADMIN_ID, "email": "admin@platform.dev", "store_id": STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_admin
    return previous


# --- Regla de acceso ------------------------------------------------------------


@pytest.mark.parametrize(
    "values",
    [
        {"subscription_status": "past_due", "grace_ends_at": LONG_AGO},
        {"subscription_status": "expired"},
        {"subscription_status": "trial", "trial_expires_at": LONG_AGO},
        {"access_status": "suspended", "is_active": False},
    ],
    ids=["gracia-vencida", "expirada", "prueba-vencida", "suspendida"],
)
def test_exempt_store_always_has_full_access(values):
    store = Store(id=STORE, name="Mi tienda", billing_exempt=True, **values)
    assert store.access().level is AccessLevel.FULL


@pytest.mark.parametrize(("status", "level"), [("blocked", AccessLevel.BLOCKED), ("archived", AccessLevel.ARCHIVED)])
def test_block_and_archive_still_win_over_exempt(status, level):
    store = Store(id=STORE, name="Mi tienda", billing_exempt=True, access_status=status)
    assert store.access().level is level


# --- Trabajos diarios -----------------------------------------------------------


async def test_daily_jobs_ignore_exempt_stores(db_session):
    repo = StoreRepository(db_session)
    audit = BillingAuditLogRepository(db_session)

    await _set_store(db_session, billing_exempt=True, subscription_status="active", next_billing_date=LONG_AGO)
    assert await MarkPastDueUseCase(repo, audit).execute() == 0

    await _set_store(db_session, subscription_status="past_due", grace_period_started_at=LONG_AGO,
                     grace_ends_at=LONG_AGO)
    assert await ProcessGracePeriodUseCase(repo, audit).execute() == 0

    await _set_store(db_session, subscription_status="trial", trial_expires_at=LONG_AGO)
    assert await ExpireTrialsUseCase(repo, audit).execute() == 0

    await _set_store(db_session, access_status="suspended", suspended_at=LONG_AGO)
    assert await ArchiveStoresUseCase(repo, audit).execute() == 0

    await db_session.commit()
    store = await _store(db_session)
    assert store.access_status == "suspended"  # nada lo movio
    assert store.archived_at is None


async def test_exempt_stores_get_no_billing_emails(db_session):
    await _set_store(db_session, billing_exempt=True, subscription_status="past_due",
                     grace_period_started_at=LONG_AGO, grace_ends_at=datetime.now(UTC) + timedelta(days=1))
    sender = RecordingSender()
    notifier = BillingNotifier(UserRepository(db_session), BillingNotificationRepository(db_session), sender)

    await SendBillingNoticesUseCase(StoreRepository(db_session), notifier).execute()

    assert sender.sent == []


# --- Endpoint ---------------------------------------------------------------------


async def test_marking_exempt_unlocks_a_store_in_read_only_and_is_audited(client, db_session):
    await _set_store(db_session, subscription_status="past_due", grace_period_started_at=LONG_AGO,
                     grace_ends_at=LONG_AGO, access_status="suspended", is_active=False,
                     suspended_at=LONG_AGO, read_only_since=LONG_AGO)
    previous = await _as_admin(db_session)

    response = await client.patch(
        f"/api/v1/platform/stores/{STORE}/plan", json={"billing_exempt": True, "reason": "Tienda del dueno"}
    )
    again = await client.patch(
        f"/api/v1/platform/stores/{STORE}/plan", json={"billing_exempt": True, "reason": "Tienda del dueno"}
    )

    assert response.status_code == 200, response.text
    assert response.json()["changed"] is True
    assert again.json()["changed"] is False
    store = await _store(db_session)
    assert store.billing_exempt is True
    assert store.billing_exempt_reason == "Tienda del dueno"
    assert store.subscription_status == "active"
    assert store.access_status == "active"
    assert store.read_only_since is None
    assert store.grace_ends_at is None and store.next_billing_date is None

    log = (await client.get("/api/v1/platform/audit", params={"store_id": str(STORE)})).json()["items"]
    assert [e["action"] for e in log] == ["store.exempt_changed"]
    assert log[0]["after"]["billing_exempt"] is True

    # El dueno ve "Sin cobro", sin el motivo.
    app.dependency_overrides[dependencies.get_current_user] = previous
    status = (await client.get("/api/v1/billing/status")).json()
    assert status["billing_exempt"] is True
    assert status["access_level"] == "full"
    history = await client.get("/api/v1/billing/history")
    assert history.json()["items"][0]["kind"] == "exempt_on"
    assert "Tienda del dueno" not in history.text


async def test_removing_the_exemption_sets_a_billing_date(client, db_session):
    await _set_store(db_session, billing_exempt=True, billing_exempt_reason="x", subscription_status="active")
    await _as_admin(db_session)

    default = await client.patch(
        f"/api/v1/platform/stores/{STORE}/plan", json={"billing_exempt": False, "reason": "Empieza a pagar"}
    )

    assert default.status_code == 200
    next_date = datetime.fromisoformat(default.json()["next_billing_date"])
    assert timedelta(days=27) < next_date - datetime.now(UTC) < timedelta(days=32)
    store = await _store(db_session)
    assert store.billing_exempt is False
    assert store.billing_exempt_reason is None

    await _set_store(db_session, billing_exempt=True)
    chosen = datetime(2027, 3, 1, tzinfo=UTC)
    explicit = await client.patch(
        f"/api/v1/platform/stores/{STORE}/plan",
        json={"billing_exempt": False, "reason": "Empieza a pagar", "next_billing_date": chosen.isoformat()},
    )
    assert datetime.fromisoformat(explicit.json()["next_billing_date"]) == chosen


async def test_no_payments_on_an_exempt_store(client, db_session):
    await _set_store(db_session, billing_exempt=True, subscription_status="active")
    await _as_admin(db_session)

    response = await client.post(
        f"/api/v1/platform/stores/{STORE}/payments", json={"reference": "QR-9", "amount": "70.00", "months": 1}
    )

    assert response.status_code == 409


async def test_support_cannot_change_the_exemption(client, db_session):
    await _as_admin(db_session, role="support")
    response = await client.patch(
        f"/api/v1/platform/stores/{STORE}/plan", json={"billing_exempt": True, "reason": "Tienda del dueno"}
    )
    assert response.status_code == 403


async def test_reason_is_required(client, db_session):
    await _as_admin(db_session)
    response = await client.patch(f"/api/v1/platform/stores/{STORE}/plan", json={"billing_exempt": True})
    assert response.status_code == 422
