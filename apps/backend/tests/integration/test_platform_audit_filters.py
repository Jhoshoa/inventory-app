"""Registro de Plataforma con filtros por persona, tienda, tipo y fecha (PLAN §6.8)."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest

from src.infrastructure.database.models import PlatformAuditLogModel, StoreModel
from src.main import app
from src.presentation import dependencies
from tests.people import person

ADMIN, BILLING = UUID(int=9501), UUID(int=9502)
STAFF_STORE, SHOP_A, SHOP_B = UUID(int=9500), UUID(int=9510), UUID(int=9511)


def _entry(actor, email, action, store, when, reason="x"):
    return PlatformAuditLogModel(
        id=uuid4(), actor_id=actor, actor_email=email, action=action, store_id=store,
        before={}, after={}, reason=reason, created_at=when, ip="190.129.1.2", user_agent="Mozilla/5.0 (iPhone)",
    )


@pytest.fixture
async def log(db_session):
    s = db_session
    s.add(StoreModel(id=STAFF_STORE, name="Tienda del admin", billing_exempt=True))
    s.add(StoreModel(id=SHOP_A, name="Bazar Uno"))
    s.add(StoreModel(id=SHOP_B, name="Bazar Dos"))
    s.add_all(person(id=ADMIN, email="admin@platform.dev", role="owner", store_id=STAFF_STORE, is_active=True,
                    platform_role="admin"))
    s.add_all(person(id=BILLING, email="cobranza@platform.dev", role="owner", store_id=STAFF_STORE, is_active=True,
                    platform_role="billing"))
    await s.flush()
    s.add_all([
        # 30/11 23:30 en Bolivia = 1/12 03:30 UTC: cuenta como 30/11.
        _entry(ADMIN, "admin@platform.dev", "payment.recorded", SHOP_A, datetime(2026, 12, 1, 3, 30, tzinfo=UTC)),
        _entry(BILLING, "cobranza@platform.dev", "payment.recorded", SHOP_B, datetime(2026, 12, 10, 15, tzinfo=UTC)),
        _entry(ADMIN, "admin@platform.dev", "store.blocked", SHOP_B, datetime(2026, 12, 15, 15, tzinfo=UTC)),
        _entry(ADMIN, "admin@platform.dev", "plan.updated", None, datetime(2026, 12, 20, 15, tzinfo=UTC)),
    ])
    await s.commit()

    async def as_admin():
        return {"id": ADMIN, "email": "admin@platform.dev", "store_id": STAFF_STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_admin


async def _audit(client, **params):
    response = await client.get("/api/v1/platform/audit", params=params)
    assert response.status_code == 200, response.text
    return response.json()["items"]


async def test_entries_carry_the_store_name(client, log):
    items = await _audit(client)
    assert [i["action"] for i in items] == ["plan.updated", "store.blocked", "payment.recorded", "payment.recorded"]
    assert [i["store_name"] for i in items] == [None, "Bazar Dos", "Bazar Dos", "Bazar Uno"]
    assert (items[0]["ip"], items[0]["user_agent"]) == ("190.129.1.2", "Mozilla/5.0 (iPhone)")


async def test_filters_combine(client, log):
    assert len(await _audit(client, store_id=str(SHOP_B))) == 2
    assert [i["actor_email"] for i in await _audit(client, actor_id=str(BILLING))] == ["cobranza@platform.dev"]
    assert len(await _audit(client, action="payment.recorded")) == 2
    only = await _audit(client, store_id=str(SHOP_B), action="payment.recorded", actor_id=str(BILLING))
    assert len(only) == 1


async def test_dates_are_bolivia_days_both_included(client, log):
    november = await _audit(client, **{"from": "2026-11-30", "to": "2026-11-30"})
    assert [i["store_name"] for i in november] == ["Bazar Uno"]
    december = await _audit(client, **{"from": "2026-12-01", "to": "2026-12-15"})
    assert [i["action"] for i in december] == ["store.blocked", "payment.recorded"]
    since = await _audit(client, **{"from": "2026-12-16"})
    assert [i["action"] for i in since] == ["plan.updated"]
    bad = await client.get("/api/v1/platform/audit", params={"from": "2026-12-10", "to": "2026-12-01"})
    assert bad.status_code == 400


async def test_actors_for_the_filter(client, log):
    response = await client.get("/api/v1/platform/audit/actors")
    assert response.json() == [
        {"id": str(ADMIN), "email": "admin@platform.dev"},
        {"id": str(BILLING), "email": "cobranza@platform.dev"},
    ]
