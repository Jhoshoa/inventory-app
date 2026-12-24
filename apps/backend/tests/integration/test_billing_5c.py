"""Fase 5c (plan de sucursales §14.12.6): el dueño pide otro negocio, más sucursales o una
función; solo la plataforma crea el negocio, con días de prueba o sin prueba y N días para
pagar; un doble toque no crea dos; el dueño ve todos sus negocios en "Mi cuenta"."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import func, select

from src.config.settings import settings
from src.infrastructure.database.models import BranchModel, MembershipModel, StoreModel, StoreRequestModel, UserModel
from src.main import app
from src.presentation import dependencies
from tests.integration.test_billing_5a import STAFF_STORE, _staff
from tests.integration.test_memberships import OWNER_ID, STORE_ID

API = "/api/v1"
OWNER_EMAIL = "dev@local.dev"


@pytest.fixture(autouse=True)
def released(monkeypatch):
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")


async def _owner_membership(session):
    if not (await session.execute(select(MembershipModel).where(MembershipModel.user_id == OWNER_ID))).scalars().first():
        session.add(MembershipModel(user_id=OWNER_ID, store_id=STORE_ID, role="owner", is_active=True))
        await session.commit()


async def _ask(client, **body):
    return await client.post(f"{API}/billing/requests", json={"kind": "new_store", "store_name": "Ferretería Sur", **body})


async def _as_staff(session):
    owner = app.dependency_overrides[dependencies.get_current_user]
    await _staff(session)
    return owner


def _as(override):
    app.dependency_overrides[dependencies.get_current_user] = override


async def _stores(session) -> int:
    return (await session.execute(select(func.count()).select_from(StoreModel))).scalar_one()


async def test_the_owner_asks_and_cannot_flood_the_inbox(client, db_session):
    before = await _stores(db_session)
    first = await _ask(client, city="Cochabamba", note="Otro rubro")
    second = await client.post(f"{API}/billing/requests", json={"kind": "more_branches", "branches_wanted": 2})
    third = await client.post(f"{API}/billing/requests", json={"kind": "feature", "feature_key": "multi_branch"})

    assert (first.status_code, second.status_code, third.status_code) == (201, 201, 409)
    assert await _stores(db_session) == before  # pedir no crea nada
    mine = (await client.get(f"{API}/billing/requests")).json()
    assert {r["kind"] for r in mine} == {"new_store", "more_branches"}
    assert all("decided_by_email" not in r for r in mine)


async def test_a_request_needs_what_it_asks_for(client, db_session):
    assert (await client.post(f"{API}/billing/requests", json={"kind": "new_store"})).status_code == 400
    bad_feature = await client.post(f"{API}/billing/requests", json={"kind": "feature", "feature_key": "nope"})
    assert bad_feature.status_code == 400


async def test_the_admin_creates_the_store_from_the_request_with_a_trial(client, db_session):
    await _owner_membership(db_session)
    request_id = (await _ask(client)).json()["id"]
    owner = await _as_staff(db_session)

    listed = (await client.get(f"{API}/platform/store-requests")).json()
    item = next(i for i in listed["items"] if i["id"] == request_id)
    assert listed["open_count"] == 1
    assert [s["store_id"] for s in item["account_stores"]] == [str(STORE_ID)]
    assert item["store_name_from"] and item["user_email"] == OWNER_EMAIL

    body = {"request_id": request_id, "store_name": "Ferretería Sur", "plan_code": "standard", "trial_days": 15,
            "reason": "Cliente de confianza", "idempotency_key": "create-5c-trial"}
    created = await client.post(f"{API}/platform/accounts/stores", json=body)
    again = await client.post(f"{API}/platform/accounts/stores", json=body)

    assert created.status_code == 201, created.text
    assert again.json()["already_applied"] is True and again.json()["store_id"] == created.json()["store_id"]
    new_id = UUID(created.json()["store_id"])
    store = await db_session.get(StoreModel, new_id)
    expires = store.trial_expires_at if store.trial_expires_at.tzinfo else store.trial_expires_at.replace(tzinfo=UTC)
    assert store.subscription_status == "trial" and timedelta(days=14) < expires - datetime.now(UTC) <= timedelta(days=15)
    primary = (await db_session.execute(select(BranchModel).where(BranchModel.store_id == new_id))).scalars().all()
    assert [b.is_primary for b in primary] == [True]
    member = (await db_session.execute(select(MembershipModel).where(MembershipModel.store_id == new_id))).scalar_one()
    assert (member.user_id, member.role) == (OWNER_ID, "owner")
    request = await db_session.get(StoreRequestModel, UUID(request_id))
    assert (request.status, request.created_store_id) == ("approved", new_id)

    _as(owner)
    account = (await client.get(f"{API}/billing/my-stores")).json()
    assert len(account["stores"]) == 2 and account["stores"][0]["current"] is True
    assert "Ferretería Sur" in {s["name"] for s in account["stores"]}
    options = (await client.get(f"{API}/me/memberships")).json()
    assert str(new_id) in str(options)


async def test_without_trial_the_first_month_is_due_with_days_to_pay(client, db_session):
    await _owner_membership(db_session)
    await _as_staff(db_session)

    created = await client.post(
        f"{API}/platform/accounts/stores",
        json={"owner_email": OWNER_EMAIL, "store_name": "Kiosco Norte", "plan_code": "standard", "trial_days": 0,
              "pay_days": 5, "reason": "Segundo negocio, sin prueba", "idempotency_key": "create-5c-notrial"},
    )

    assert created.status_code == 201, created.text
    assert created.json()["subscription_status"] == "past_due" and created.json()["pay_until"]
    from src.infrastructure.database.repositories.store_repository import StoreRepository

    store = await StoreRepository(db_session).get_by_id(UUID(created.json()["store_id"]))
    assert store.trial_expires_at is None
    assert store.access().level.value == "full"
    assert store.access(datetime.now(UTC) + timedelta(days=6)).level.value == "read_only"
    record = (await db_session.execute(select(StoreRequestModel).where(StoreRequestModel.idempotency_key == "create-5c-notrial"))).scalar_one()
    assert record.status == "approved" and record.store_id is None


async def test_an_unknown_account_or_missing_owner_is_refused(client, db_session):
    await _as_staff(db_session)
    body = {"store_name": "Nada", "plan_code": "standard", "trial_days": 0, "reason": "x" * 5, "idempotency_key": "create-5c-none"}
    assert (await client.post(f"{API}/platform/accounts/stores", json={**body, "owner_email": "nadie@x.y"})).status_code == 404
    assert (await client.post(f"{API}/platform/accounts/stores", json=body)).status_code == 400


async def test_only_the_admin_role_creates_stores(client, db_session):
    billing_id = UUID(int=7601)
    db_session.add(StoreModel(id=UUID(int=7600), name="Tienda cobro", billing_exempt=True))
    await db_session.flush()
    db_session.add(UserModel(id=billing_id, email="cobro5c@platform.dev", role="owner", store_id=UUID(int=7600),
                             is_active=True, platform_role="billing"))
    await db_session.commit()

    async def as_billing():
        return {"id": billing_id, "email": "cobro5c@platform.dev", "store_id": UUID(int=7600)}

    _as(as_billing)
    response = await client.post(
        f"{API}/platform/accounts/stores",
        json={"owner_email": OWNER_EMAIL, "store_name": "No", "plan_code": "standard", "trial_days": 0,
              "reason": "Intento", "idempotency_key": "create-5c-billing"},
    )
    assert response.status_code == 403


async def test_rejecting_tells_the_owner_why_and_a_new_store_is_approved_by_creating_it(client, db_session):
    request_id = (await _ask(client)).json()["id"]
    owner = await _as_staff(db_session)

    approve = await client.post(f"{API}/platform/store-requests/{request_id}/decide", json={"approve": True, "note": "Ok, listo"})
    reject = await client.post(f"{API}/platform/store-requests/{request_id}/decide", json={"approve": False, "note": "Falta el NIT"})
    twice = await client.post(f"{API}/platform/store-requests/{request_id}/decide", json={"approve": False, "note": "Otra vez"})

    assert (approve.status_code, reject.status_code, twice.status_code) == (409, 200, 409)
    overview = (await client.get(f"{API}/platform/overview")).json()
    assert overview["open_store_requests"] == 0
    _as(owner)
    mine = (await client.get(f"{API}/billing/requests")).json()
    assert (mine[0]["status"], mine[0]["decision_note"]) == ("rejected", "Falta el NIT")


async def test_the_admin_sees_the_trials_of_an_account(client, db_session):
    await _owner_membership(db_session)
    await _as_staff(db_session)
    stores = (await client.get(f"{API}/platform/accounts/stores", params={"email": OWNER_EMAIL})).json()
    assert [s["store_id"] for s in stores] == [str(STORE_ID)]
    assert str(STAFF_STORE) not in str(stores)
