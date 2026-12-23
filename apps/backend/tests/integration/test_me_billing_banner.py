"""/auth/me trae lo que necesita el aviso del marco: días de gracia y si la tienda está exenta."""

from datetime import UTC, datetime, timedelta

from src.infrastructure.database.models import StoreModel
from src.presentation import dependencies


async def _store(db_session) -> StoreModel:
    return await db_session.get(StoreModel, dependencies.DEV_STORE_ID)


async def test_me_without_debt_has_no_grace_days(client):
    body = (await client.get("/api/v1/auth/me")).json()
    assert body["grace_days_remaining"] is None
    assert body["billing_exempt"] is False


async def test_me_in_grace_reports_the_days_left(client, db_session):
    store = await _store(db_session)
    store.subscription_status = "past_due"
    store.grace_period_started_at = datetime.now(UTC) - timedelta(days=1)
    store.grace_ends_at = datetime.now(UTC) + timedelta(days=3, hours=1)
    await db_session.commit()

    body = (await client.get("/api/v1/auth/me")).json()

    assert body["subscription_status"] == "past_due"
    assert body["grace_days_remaining"] == 4


async def test_me_marks_exempt_stores(client, db_session):
    store = await _store(db_session)
    store.billing_exempt = True
    await db_session.commit()

    assert (await client.get("/api/v1/auth/me")).json()["billing_exempt"] is True
