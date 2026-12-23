"""Funciones por tienda desde Plataforma (PLAN de plataforma §6.7 y §8)."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models import BillingAuditLogModel, StoreFeatureModel, StoreModel, UserModel
from src.main import app
from src.presentation import dependencies

NOW = datetime.now(UTC)
STAFF_ID = UUID(int=9001)
STAFF_STORE = UUID(int=9000)
BASIC, MULTI, ARCHIVED = (UUID(int=9100 + i) for i in range(3))


@pytest.fixture(autouse=True)
def _switches(monkeypatch):
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", False)


@pytest.fixture
async def world(db_session):
    s = db_session
    s.add(StoreModel(id=STAFF_STORE, name="Tienda del admin", billing_exempt=True))
    s.add(StoreModel(id=BASIC, name="Bazar Uno", subscription_status="active"))
    s.add(StoreModel(id=MULTI, name="Bazar Grande", subscription_status="active", plan_code="multi_branch"))
    s.add(StoreModel(id=ARCHIVED, name="Cerrada", plan_code="multi_branch", access_status="archived"))
    s.add(UserModel(id=STAFF_ID, email="staff@platform.dev", role="owner", store_id=STAFF_STORE, is_active=True,
                    platform_role="admin"))
    await s.commit()

    async def as_staff():
        return {"id": STAFF_ID, "email": "staff@platform.dev", "store_id": STAFF_STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_staff

    async def set_role(role):
        user = await s.get(UserModel, STAFF_ID)
        user.platform_role = role
        await s.commit()

    return set_role


async def _features(client, store_id):
    body = (await client.get(f"/api/v1/platform/stores/{store_id}/features")).json()
    return body, {i["key"]: i for i in body["items"]}


def _put(client, store_id, key, **body):
    return client.put(f"/api/v1/platform/stores/{store_id}/features/{key}", json={"reason": "Prueba de soporte", **body})


async def test_plan_features_show_with_the_global_switch(client, world, monkeypatch):
    body, items = await _features(client, MULTI)
    assert body["plan_name"] == "Multi-sucursal"
    assert list(items) == ["multi_branch", "transfers", "branch_manager_role", "consolidated_reports"]
    multi = items["multi_branch"]
    assert (multi["in_plan"], multi["entitled"], multi["origin"], multi["global_on"], multi["active"]) == (
        True, True, "plan", False, False,
    )
    assert multi["limit_label"] == "sucursales"

    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)
    _, items = await _features(client, MULTI)
    assert items["multi_branch"]["active"] is True

    _, basic = await _features(client, BASIC)
    assert all(i["entitled"] is False and i["origin"] is None for i in basic.values())


async def test_gift_a_feature_with_limit_and_end_date(client, world, db_session):
    until = (NOW + timedelta(days=30)).replace(microsecond=0)
    response = await _put(client, BASIC, "multi_branch", mode="on", limit_value=3, expires_at=until.isoformat())

    assert response.status_code == 200
    feature = response.json()["feature"]
    assert (feature["entitled"], feature["origin"], feature["limit"]) == (True, "manual", 3)
    assert datetime.fromisoformat(feature["expires_at"]) == until
    assert feature["note"] == "Prueba de soporte"
    assert feature["granted_by_email"] == "staff@platform.dev"

    audit = (await client.get("/api/v1/platform/audit")).json()["items"][0]
    assert audit["action"] == "store.feature_changed"
    assert audit["before"] == {"feature": "multi_branch", "enabled": False, "origin": None, "limit": None, "expires_at": None}
    assert audit["after"]["enabled"] is True and audit["after"]["limit"] == 3
    entry = (
        await db_session.execute(select(BillingAuditLogModel).where(BillingAuditLogModel.store_id == BASIC))
    ).scalar_one()
    assert entry.reason == "feature_changed"


async def test_same_values_is_a_no_op(client, world):
    await _put(client, BASIC, "transfers", mode="on")
    again = await _put(client, BASIC, "transfers", mode="on")
    assert again.json()["changed"] is False
    actions = [e["action"] for e in (await client.get("/api/v1/platform/audit")).json()["items"]]
    assert actions.count("store.feature_changed") == 1


async def test_take_away_a_plan_feature_and_give_it_back(client, world, db_session):
    off = await _put(client, MULTI, "transfers", mode="off")
    assert off.json()["feature"]["entitled"] is False
    assert off.json()["feature"]["origin"] == "manual"

    back = await _put(client, MULTI, "transfers", mode="plan")
    assert back.json()["changed"] is True
    assert (back.json()["feature"]["entitled"], back.json()["feature"]["origin"]) == (True, "plan")
    rows = (await db_session.execute(select(StoreFeatureModel))).scalars().all()
    assert rows == []

    nothing = await _put(client, MULTI, "transfers", mode="plan")
    assert nothing.json()["changed"] is False


async def test_expired_gift_falls_back_to_the_plan(client, world, db_session):
    db_session.add(StoreFeatureModel(store_id=BASIC, feature="consolidated_reports", enabled=True,
                                     granted_at=NOW - timedelta(days=31), expires_at=NOW - timedelta(days=1)))
    await db_session.commit()
    _, items = await _features(client, BASIC)
    assert items["consolidated_reports"]["entitled"] is False
    assert items["consolidated_reports"]["origin"] is None
    # Se muestra que tuvo una prueba y cuándo venció.
    assert items["consolidated_reports"]["expired_enabled"] is True
    assert datetime.fromisoformat(items["consolidated_reports"]["expired_at"]) < NOW

    # "Según el plan" limpia la fila vencida sin registrar un cambio que no existió.
    cleanup = await _put(client, BASIC, "consolidated_reports", mode="plan")
    assert cleanup.json()["changed"] is False
    assert (await db_session.execute(select(StoreFeatureModel))).scalars().all() == []


@pytest.mark.parametrize(
    ("key", "body", "status"),
    [
        ("gold", {"mode": "on"}, 404),
        ("transfers", {"mode": "on", "limit_value": 3}, 400),  # sin límite
        ("multi_branch", {"mode": "on", "limit_value": 0}, 422),
        ("multi_branch", {"mode": "on", "expires_at": "2020-01-01T00:00:00Z"}, 400),
        ("multi_branch", {"mode": "on", "expires_at": "2099-01-01T00:00:00Z"}, 400),
        ("multi_branch", {"mode": "maybe"}, 422),
    ],
)
async def test_validation(client, world, key, body, status):
    assert (await _put(client, BASIC, key, **body)).status_code == status


async def test_only_admin_changes_features(client, world):
    await world("billing")
    assert (await _put(client, BASIC, "multi_branch", mode="on")).status_code == 403
    assert (await client.get(f"/api/v1/platform/stores/{BASIC}/features")).status_code == 200
    assert (await client.get("/api/v1/platform/features")).status_code == 200
    await world("support")
    assert (await _put(client, BASIC, "multi_branch", mode="on")).status_code == 403


async def test_unknown_store_is_404(client, world):
    missing = UUID(int=1)
    assert (await client.get(f"/api/v1/platform/stores/{missing}/features")).status_code == 404
    assert (await _put(client, missing, "multi_branch", mode="on")).status_code == 404


async def test_catalog_counts_plans_stores_and_global(client, world, monkeypatch):
    await _put(client, BASIC, "consolidated_reports", mode="on")
    await _put(client, MULTI, "transfers", mode="off")
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)

    items = {i["key"]: i for i in (await client.get("/api/v1/platform/features")).json()["items"]}
    assert items["multi_branch"]["plans"] == ["Multi-sucursal"]
    assert items["multi_branch"]["stores"] == 1  # la archivada no cuenta
    assert items["transfers"]["stores"] == 0  # se la quitaron a mano
    assert items["transfers"]["manual_stores"] == 1
    assert items["consolidated_reports"]["stores"] == 2  # plan + regalo
    assert items["multi_branch"]["global_on"] is True
    assert items["multi_branch"]["global_setting"] == "MULTI_BRANCH_RELEASED"


async def test_plan_features_can_be_edited(client, world):
    response = await client.put(
        "/api/v1/platform/plans/standard",
        json={"features": ["consolidated_reports", "consolidated_reports"], "reason": "Reportes para todos"},
    )
    assert response.status_code == 200
    assert response.json()["plan"]["features"] == ["consolidated_reports"]
    _, items = await _features(client, BASIC)
    assert items["consolidated_reports"]["origin"] == "plan"
    audit = (await client.get("/api/v1/platform/audit")).json()["items"][0]
    assert audit["before"] == {"code": "standard", "features": []}
    assert audit["after"] == {"code": "standard", "features": ["consolidated_reports"]}

    bad = await client.put("/api/v1/platform/plans/standard", json={"features": ["gold"], "reason": "Nada"})
    assert bad.status_code == 400


async def test_owner_history_says_features_updated_without_the_note(client, world, db_session):
    db_session.add(UserModel(id=UUID(int=9200), email="owner@bazar.dev", role="owner", store_id=BASIC, is_active=True))
    await db_session.commit()
    await _put(client, BASIC, "multi_branch", mode="on", reason="Nota secreta del equipo")

    async def as_owner():
        return {"id": UUID(int=9200), "email": "owner@bazar.dev", "store_id": BASIC}

    app.dependency_overrides[dependencies.get_current_user] = as_owner
    response = await client.get("/api/v1/billing/history")
    assert response.json()["items"][0]["kind"] == "features_updated"
    assert "secreta" not in response.text and "staff@platform.dev" not in response.text


async def test_capability_catalog_lists_base_and_optional(client, world):
    body = (await client.get("/api/v1/platform/capabilities")).json()
    areas = {a["name"]: a["items"] for a in body["areas"]}
    pos = next(i for i in areas["Ventas"] if i["key"] == "pos")
    assert pos["kind"] == "base" and set(pos["plans"]) == set(body["plans"])
    multi = next(i for i in areas["Sucursales"] if i["key"] == "multi_branch")
    assert multi["kind"] == "optional" and multi["global_on"] is False
    assert multi["plans"] == ["Multi-sucursal"]  # Estándar no la incluye
