"""Corregir el vencimiento (docs/planes-v2/PLAN.md §3.1): fecha y estado juntos,
como un pago sin monto; limites de fecha; historial del dueno con texto fijo."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest

from src.application.ports.email_sender import IEmailSender
from src.config.settings import settings
from src.infrastructure.database.models import HeldSyncChangeModel, StoreModel
from src.main import app
from src.presentation import dependencies
from tests.people import person

BO = ZoneInfo("America/La_Paz")
NOW = datetime.now(UTC)
TODAY = NOW.astimezone(BO).date()
STAFF, STAFF_STORE = UUID(int=8401), UUID(int=8400)
READ_ONLY, TRIAL, EXEMPT, BLOCKED = (UUID(int=8410 + i) for i in range(4))


class Alerts(IEmailSender):
    def __init__(self):
        self.alerts: list[tuple[str, list[str]]] = []

    @property
    def enabled(self) -> bool:
        return True

    async def send_invitation(self, **_kwargs) -> None:  # pragma: no cover
        raise AssertionError

    async def send_platform_alert(self, *, to_email, title, lines) -> None:
        self.alerts.append((title, lines))


@pytest.fixture(autouse=True)
def _switch_on(monkeypatch):
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 7)


@pytest.fixture
async def world(db_session):
    s = db_session
    s.add(StoreModel(id=STAFF_STORE, name="Tienda del admin", billing_exempt=True))
    s.add(StoreModel(id=READ_ONLY, name="Minimarket El Sol", subscription_status="past_due",
                     next_billing_date=NOW - timedelta(days=20), grace_period_started_at=NOW - timedelta(days=20),
                     grace_ends_at=NOW - timedelta(days=13), access_status="suspended", is_active=False,
                     suspended_at=NOW - timedelta(days=13), read_only_since=NOW - timedelta(days=13)))
    s.add(StoreModel(id=TRIAL, name="Kiosko Nuevo", subscription_status="trial", trial_expires_at=NOW + timedelta(days=3)))
    s.add(StoreModel(id=EXEMPT, name="Tienda Gratis", billing_exempt=True, subscription_status="active"))
    s.add(StoreModel(id=BLOCKED, name="Bazar Raro", subscription_status="active", access_status="blocked",
                     next_billing_date=NOW + timedelta(days=5)))
    s.add_all(person(id=STAFF, email="staff@platform.dev", role="owner", store_id=STAFF_STORE, is_active=True,
                    platform_role="admin"))
    await s.flush()
    s.add(HeldSyncChangeModel(id=uuid4(), store_id=READ_ONLY, device_id="d1", client_change_id="c1", entity="sale",
                              operation="create", entity_id=uuid4(), payload={}, client_created_at=NOW))
    await s.commit()

    async def as_staff():
        return {"id": STAFF, "email": "staff@platform.dev", "store_id": STAFF_STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_staff
    sender = Alerts()
    app.dependency_overrides[dependencies.get_email_sender] = lambda: sender
    return sender


def _url(store_id):
    return f"/api/v1/platform/stores/{store_id}/due-date"


async def test_read_only_store_is_back_up_to_date_like_a_payment(client, world, db_session):
    day = TODAY + timedelta(days=24)
    response = await client.post(_url(READ_ONLY), json={"date": day.isoformat(), "reason": "Pago por fuera del banco"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["field"] == "next_billing_date" and body["reactivated"] is True
    after = datetime.fromisoformat(body["after"]).astimezone(BO)
    assert (after.date(), after.hour, after.minute) == (day, 23, 59)

    detail = (await client.get(f"/api/v1/platform/stores/{READ_ONLY}")).json()
    assert detail["state"] in ("active", "due_soon") and detail["access_level"] == "full"
    assert detail["grace_ends_at"] is None

    log = (await client.get("/api/v1/platform/audit", params={"action": "store.due_date_changed"})).json()["items"]
    assert log[0]["reason"] == "Pago por fuera del banco"
    assert world.alerts and world.alerts[0][0] == "Vencimiento corregido: Minimarket El Sol"


async def test_trial_store_changes_the_end_of_the_trial(client, world):
    day = TODAY + timedelta(days=10)
    body = (await client.post(_url(TRIAL), json={"date": day.isoformat(), "reason": "Regalo 1 semana"})).json()
    assert body["field"] == "trial_expires_at" and body["reactivated"] is False
    detail = (await client.get(f"/api/v1/platform/stores/{TRIAL}")).json()
    assert detail["state"] == "trial"
    assert datetime.fromisoformat(detail["trial_expires_at"]).astimezone(BO).date() == day


async def test_limits_and_rejected_stores(client, world):
    def post(store, day):
        return client.post(_url(store), json={"date": day.isoformat(), "reason": "Prueba"})

    assert (await post(READ_ONLY, TODAY - timedelta(days=1))).status_code == 400
    too_far = await post(READ_ONLY, TODAY + timedelta(days=401))
    assert too_far.status_code == 400 and "13 meses" in too_far.json()["detail"]
    assert (await post(READ_ONLY, TODAY)).status_code == 200
    assert (await post(EXEMPT, TODAY + timedelta(days=5))).status_code == 409
    assert (await post(BLOCKED, TODAY + timedelta(days=5))).status_code == 409


async def test_owner_history_shows_a_fixed_text(client, world, db_session):
    await client.post(_url(READ_ONLY), json={"date": (TODAY + timedelta(days=5)).isoformat(), "reason": "Secreto interno"})
    owner = UUID(int=8499)
    db_session.add_all(person(id=owner, email="dueno@sol.bo", role="owner", store_id=READ_ONLY, is_active=True))
    await db_session.commit()

    async def as_owner():
        return {"id": owner, "email": "dueno@sol.bo", "store_id": READ_ONLY}

    app.dependency_overrides[dependencies.get_current_user] = as_owner
    response = await client.get("/api/v1/billing/history")
    assert response.status_code == 200
    items = response.json()["items"]
    assert items[0]["kind"] == "due_date_changed"
    assert "Secreto" not in response.text and "staff@platform.dev" not in response.text


def test_end_of_day_is_bolivia():
    from src.application.use_cases.billing.set_due_date import end_of_day

    assert end_of_day(date(2027, 1, 21)) == datetime(2027, 1, 22, 3, 59, 59, tzinfo=UTC)
