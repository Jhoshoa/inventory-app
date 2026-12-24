"""Fase 5a (plan de sucursales §14.12): el cobro cuenta las sucursales extra activas, el
plan trae el tope de sucursales y el dueño y la plataforma ven el mismo desglose."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from sqlalchemy import select, update

from src.config.settings import settings
from src.infrastructure.database.models import BranchModel, PlanModel, StoreFeatureModel, StoreModel, UserModel
from src.main import app
from src.presentation import dependencies
from tests.integration.test_memberships import STORE_ID, _other_branch

API = "/api/v1"
STAFF_ID = UUID(int=7501)
STAFF_STORE = UUID(int=7500)


@pytest.fixture(autouse=True)
def released(monkeypatch):
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")


async def _on_plan(session, code: str) -> None:
    await session.execute(
        update(StoreModel)
        .where(StoreModel.id == STORE_ID)
        .values(plan_code=code, subscription_status="active", next_billing_date=datetime.now(UTC) + timedelta(days=10))
    )
    await session.commit()


async def _staff(session):
    session.add(StoreModel(id=STAFF_STORE, name="Tienda del admin", billing_exempt=True))
    await session.flush()
    session.add(UserModel(id=STAFF_ID, email="staff5a@platform.dev", role="owner", store_id=STAFF_STORE,
                          is_active=True, platform_role="admin"))
    await session.commit()

    async def as_staff():
        return {"id": STAFF_ID, "email": "staff5a@platform.dev", "store_id": STAFF_STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_staff


def _lines(body) -> list[tuple]:
    return [(line["concept"], line["quantity"], str(Decimal(str(line["amount"])))) for line in body["price_lines"]]


async def test_a_store_with_one_branch_sees_and_pays_the_same_as_before(client, db_session):
    status = (await client.get(f"{API}/billing/status")).json()
    assert (status["plan_name"], status["monthly_amount"], status["active_branches"]) == ("Estándar", "70.00", 1)
    assert _lines(status) == [("Plan Estándar", 1, "70.00")]


async def test_extra_active_branches_are_charged_and_inactive_ones_are_not(client, db_session):
    await _on_plan(db_session, "multi_branch")
    await _other_branch(db_session)
    await _other_branch(db_session)
    await _other_branch(db_session, is_active=False)

    status = (await client.get(f"{API}/billing/status")).json()

    assert status["active_branches"] == 3
    assert _lines(status) == [("Plan Multi-sucursal", 1, "100.00"), ("Sucursales extra", 2, "50.00")]
    assert status["monthly_amount"] == "150.00"


async def test_the_platform_sees_the_same_lines_and_suggests_them(client, db_session):
    await _on_plan(db_session, "multi_branch")
    await _other_branch(db_session)
    await _staff(db_session)

    detail = (await client.get(f"{API}/platform/stores/{STORE_ID}")).json()
    assert detail["active_branches"] == 2
    assert _lines(detail) == [("Plan Multi-sucursal", 1, "100.00"), ("Sucursales extra", 1, "25.00")]
    assert Decimal(str(detail["monthly_amount"])) == Decimal("125.00")

    preview = (await client.get(f"{API}/platform/stores/{STORE_ID}/payment-preview", params={"months": 2})).json()
    assert Decimal(str(preview["suggested_amount"])) == Decimal("250.00")


async def test_the_plan_cap_limits_branches_and_a_manual_row_overrides_it(client, db_session):
    await _on_plan(db_session, "multi_branch")
    await db_session.execute(update(PlanModel).where(PlanModel.code == "multi_branch").values(branches_max=2))
    await db_session.commit()

    assert (await client.post(f"{API}/branches", json={"name": "Centro"})).status_code == 201
    over = await client.post(f"{API}/branches", json={"name": "Norte"})
    assert over.status_code == 409
    assert (over.json()["code"], over.json()["limit"]) == ("branch_limit", 2)

    db_session.add(StoreFeatureModel(store_id=STORE_ID, feature="multi_branch", enabled=True, limit_value=4))
    await db_session.commit()
    assert (await client.post(f"{API}/branches", json={"name": "Norte"})).status_code == 201


async def test_a_plan_without_cap_allows_any_number(client, db_session):
    await _on_plan(db_session, "multi_branch")
    await db_session.execute(update(PlanModel).where(PlanModel.code == "multi_branch").values(branches_max=None))
    await db_session.commit()
    for name in ("A", "B", "C", "D", "E", "F"):
        assert (await client.post(f"{API}/branches", json={"name": name})).status_code == 201
    count = len((await db_session.execute(select(BranchModel).where(BranchModel.store_id == STORE_ID))).all())
    assert count == 7


async def test_the_admin_sets_and_clears_the_cap_of_a_plan(client, db_session):
    await _staff(db_session)
    body = {"branches_included": 1, "branches_max": 3, "reason": "Tope de lanzamiento"}
    changed = await client.put(f"{API}/platform/plans/multi_branch", json=body)
    assert changed.status_code == 200, changed.text
    assert (changed.json()["plan"]["branches_included"], changed.json()["plan"]["branches_max"]) == (1, 3)

    cleared = await client.put(f"{API}/platform/plans/multi_branch", json={"branches_max": None, "reason": "Sin tope"})
    assert cleared.json()["plan"]["branches_max"] is None

    bad = await client.put(
        f"{API}/platform/plans/multi_branch", json={"branches_included": 3, "branches_max": 2, "reason": "Mal"}
    )
    assert bad.status_code == 400
    assert "tope" in bad.json()["detail"]


async def test_a_new_plan_with_multi_branch_starts_with_cap_5(client, db_session):
    await _staff(db_session)
    created = await client.post(
        f"{API}/platform/plans",
        json={"name": "Pro 2027", "monthly_price": "90", "extra_branch_price": "15", "features": ["multi_branch"],
              "reason": "Plan nuevo"},
    )
    assert created.status_code == 201, created.text
    assert (created.json()["branches_included"], created.json()["branches_max"]) == (1, 5)
