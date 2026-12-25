"""Membresías, Fase 1c (plan de sucursales §3.5, §3.6, §7).

- Escritura doble: cada cambio de users.store_id, role e is_active queda igual en
  `memberships` (trigger de la base, en SQLite y Postgres); los cajeros quedan en la Principal.
- El negocio, el rol y el estado de las membresías.
- X-Branch-Id: solo una sucursal activa del negocio donde la persona trabaja.
- Venta sin conexión enviada por otra persona: queda a nombre de quien la hizo (synced_by).
- La conciliación da 0 cuando todo cuadra y encuentra cada tipo de diferencia.
"""

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, select, text, update

from src.infrastructure.database.membership_reconciliation import (
    reconcile_memberships,
    run_daily_membership_reconciliation,
)
from src.infrastructure.database.models import (
    BranchModel,
    MembershipBranchModel,
    MembershipModel,
    StoreModel,
    UserModel,
)
from src.infrastructure.database.models.sale_model import SaleModel
from src.main import app
from src.presentation import dependencies

OWNER_ID = dependencies.DEV_USER_ID
STORE_ID = dependencies.DEV_STORE_ID


@pytest.fixture
def read_membership(monkeypatch):
    """Fase 6b: siempre se lee de las membresías (queda para no tocar cada prueba)."""


def _act_as(user_id) -> None:
    async def current_user():
        return {"id": user_id, "email": f"{user_id}@local.test"}

    app.dependency_overrides[dependencies.get_current_user] = current_user


async def _user(session, role: str = "cashier", store_id=STORE_ID, **values) -> UUID:
    user_id = uuid4()
    session.add(
        UserModel(
            id=user_id,
            email=f"{user_id.hex[:10]}@local.test",
            full_name=values.pop("full_name", f"Persona {role}"),
            store_id=store_id,
            role=role,
            is_active=values.pop("is_active", True),
        )
    )
    await session.commit()
    return user_id


async def _store(session, name: str = "Otra tienda") -> UUID:
    store_id = uuid4()
    session.add(StoreModel(id=store_id, name=name, address="Calle 1", phone="70000001"))
    await session.commit()
    return store_id


async def _memberships(session, user_id) -> dict[UUID, MembershipModel]:
    session.expire_all()
    rows = (await session.execute(select(MembershipModel).where(MembershipModel.user_id == user_id))).scalars()
    return {row.store_id: row for row in rows}


async def _branches_of(session, membership_id) -> set[UUID]:
    rows = await session.execute(
        select(MembershipBranchModel.branch_id).where(MembershipBranchModel.membership_id == membership_id)
    )
    return set(rows.scalars())


async def _primary(session, store_id=STORE_ID) -> UUID:
    return (
        await session.execute(
            select(BranchModel.id).where(BranchModel.store_id == store_id, BranchModel.is_primary.is_(True))
        )
    ).scalar_one()


async def _other_branch(session, store_id=STORE_ID, is_active: bool = True) -> UUID:
    branch_id = uuid4()
    now = datetime.now(UTC)
    await session.execute(
        BranchModel.__table__.insert().values(
            id=branch_id, store_id=store_id, name=f"Sucursal {branch_id.hex[:4]}", kind="store",
            is_primary=False, is_active=is_active, created_at=now, updated_at=now,
        )
    )
    await session.commit()
    return branch_id


# --- Escritura doble -----------------------------------------------------------------------


async def test_the_owner_has_an_active_membership_without_branch_rows(db_session):
    memberships = await _memberships(db_session, OWNER_ID)
    owner = memberships[STORE_ID]
    assert (owner.role, owner.is_active) == ("owner", True)
    # El Dueño ve todas las sucursales: sin filas.
    assert await _branches_of(db_session, owner.id) == set()
    assert (await reconcile_memberships(db_session))["problems"] == 0


async def test_a_new_cashier_works_in_the_primary_branch(db_session):
    cashier_id = await _user(db_session)
    membership = (await _memberships(db_session, cashier_id))[STORE_ID]
    assert (membership.role, membership.is_active) == ("cashier", True)
    assert await _branches_of(db_session, membership.id) == {await _primary(db_session)}


async def test_role_and_status_changes_are_mirrored(client, db_session):
    cashier_id = await _user(db_session)
    first_id = (await _memberships(db_session, cashier_id))[STORE_ID].id

    response = await client.patch(f"/api/v1/users/{cashier_id}/status", json={"is_active": False})
    assert response.status_code == 200, response.text
    membership = (await _memberships(db_session, cashier_id))[STORE_ID]
    assert membership.is_active is False
    assert membership.id == first_id

    response = await client.patch(f"/api/v1/users/{cashier_id}/status", json={"is_active": True})
    assert response.status_code == 200, response.text
    await db_session.execute(update(UserModel).where(UserModel.id == cashier_id).values(role="owner"))
    await db_session.commit()
    membership = (await _memberships(db_session, cashier_id))[STORE_ID]
    assert (membership.role, membership.is_active) == ("owner", True)
    assert (await reconcile_memberships(db_session))["problems"] == 0


async def test_an_owner_moved_to_cashier_gets_the_primary_branch(db_session):
    second_owner = await _user(db_session, role="owner")
    membership = (await _memberships(db_session, second_owner))[STORE_ID]
    assert await _branches_of(db_session, membership.id) == set()

    await db_session.execute(update(UserModel).where(UserModel.id == second_owner).values(role="cashier"))
    await db_session.commit()
    assert await _branches_of(db_session, membership.id) == {await _primary(db_session)}


async def test_changing_store_deactivates_the_old_membership(db_session):
    cashier_id = await _user(db_session)
    other_store = await _store(db_session)

    await db_session.execute(update(UserModel).where(UserModel.id == cashier_id).values(store_id=other_store))
    await db_session.commit()
    memberships = await _memberships(db_session, cashier_id)
    assert memberships[STORE_ID].is_active is False
    assert memberships[other_store].is_active is True
    assert await _branches_of(db_session, memberships[other_store].id) == {await _primary(db_session, other_store)}


async def test_unrelated_user_changes_do_not_touch_the_membership(db_session):
    cashier_id = await _user(db_session)
    before = (await _memberships(db_session, cashier_id))[STORE_ID].updated_at

    await db_session.execute(update(UserModel).where(UserModel.id == cashier_id).values(full_name="Otro nombre"))
    await db_session.execute(update(UserModel).where(UserModel.id == cashier_id).values(role="cashier"))
    await db_session.commit()
    assert (await _memberships(db_session, cashier_id))[STORE_ID].updated_at == before


# --- Contexto desde las membresías ---------------------------------------------------------


async def test_membership_mode_reads_role_and_status_from_memberships(client, db_session, read_membership):
    cashier_id = await _user(db_session)
    _act_as(cashier_id)
    me = await client.get("/api/v1/auth/me")
    assert me.status_code == 200, me.text
    assert me.json()["role"] == "cashier"

    # Solo la membresía dice "ya no trabaja aquí": no entra.
    await db_session.execute(
        update(MembershipModel).where(MembershipModel.user_id == cashier_id).values(is_active=False)
    )
    await db_session.commit()
    blocked = await client.get("/api/v1/products")
    # Igual que hoy con users.is_active = false.
    assert blocked.status_code == 401
    assert "inactivo" in blocked.text


async def test_a_person_without_membership_cannot_enter(client, db_session, read_membership):
    cashier_id = await _user(db_session)
    await db_session.execute(delete(MembershipModel).where(MembershipModel.user_id == cashier_id))
    await db_session.commit()
    _act_as(cashier_id)
    assert (await client.get("/api/v1/products")).status_code == 401


async def test_store_header_must_be_a_store_of_the_person(client, db_session):
    other_store = await _store(db_session)
    assert (await client.get("/api/v1/products", headers={"X-Store-Id": str(STORE_ID)})).status_code == 200
    response = await client.get("/api/v1/products", headers={"X-Store-Id": str(other_store)})
    assert response.status_code == 409
    assert response.json()["code"] == "store_context_mismatch"


# --- Sucursal de la petición ---------------------------------------------------------------


async def test_branch_header_accepts_only_an_active_branch_of_the_store(client, db_session):
    primary = await _primary(db_session)
    other_store = await _store(db_session)
    inactive = await _other_branch(db_session, is_active=False)

    assert (await client.get("/api/v1/products", headers={"X-Branch-Id": str(primary)})).status_code == 200
    for bad in (str(await _primary(db_session, other_store)), str(inactive), str(uuid4()), "no-es-un-id"):
        response = await client.get("/api/v1/products", headers={"X-Branch-Id": bad})
        assert response.status_code == 409, bad
        assert response.json()["code"] == "branch_context_mismatch"


async def test_a_cashier_only_gets_the_branches_assigned_to_them(client, db_session, read_membership):
    cashier_id = await _user(db_session)
    other = await _other_branch(db_session)
    _act_as(cashier_id)

    assert (await client.get("/api/v1/products", headers={"X-Branch-Id": str(await _primary(db_session))})).status_code == 200
    response = await client.get("/api/v1/products", headers={"X-Branch-Id": str(other)})
    assert response.status_code == 409

    # El Dueño trabaja en todas.
    _act_as(OWNER_ID)
    assert (await client.get("/api/v1/products", headers={"X-Branch-Id": str(other)})).status_code == 200


async def test_the_context_carries_the_branch(db_session, read_membership):
    from src.application.use_cases.auth.get_current_user_context import GetCurrentUserContextUseCase
    from src.infrastructure.database.repositories.membership_repository import MembershipRepository
    from src.infrastructure.database.repositories.store_repository import StoreRepository
    from src.infrastructure.database.repositories.user_repository import UserRepository

    use_case = GetCurrentUserContextUseCase(
        UserRepository(db_session), StoreRepository(db_session), MembershipRepository(db_session)
    )
    primary = await _primary(db_session)
    owner = await use_case.execute({"id": OWNER_ID})
    assert (owner.branch_id, owner.branch_ids) == (primary, None)

    cashier_id = await _user(db_session)
    cashier = await use_case.execute({"id": cashier_id})
    assert (cashier.branch_id, cashier.branch_ids) == (primary, frozenset({primary}))


# --- Quién hizo la venta sin conexión ------------------------------------------------------


async def _offline_sale(client, sold_by=None) -> str:
    product = await client.post("/api/v1/products", json={"name": f"Pan {uuid4().hex[:5]}", "price": "2.00", "stock": 50})
    assert product.status_code == 201, product.text
    current = await client.get("/api/v1/store-day/current")
    if current.json()["status"] != "open":
        assert (await client.post("/api/v1/store-day/open")).status_code == 201
    sale_id = str(uuid4())
    payload = {"payment_method": "efectivo", "items": [{"product_id": product.json()["id"], "quantity": 1}]}
    if sold_by is not None:
        payload["sold_by_user_id"] = str(sold_by)
    response = await client.post(
        "/api/v1/sync/push",
        json={
            "device_id": "device-1c",
            "changes": [
                {
                    "client_change_id": f"sale-{sale_id}",
                    "entity": "sale",
                    "operation": "create",
                    "entity_id": sale_id,
                    "client_created_at": datetime.now(UTC).isoformat(),
                    "payload": payload,
                }
            ],
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["results"][0]["status"] == "accepted", response.text
    return sale_id


async def _authors(session, sale_id) -> tuple[UUID | None, UUID | None]:
    session.expire_all()
    sale = await session.get(SaleModel, UUID(sale_id))
    return sale.created_by_user_id, sale.synced_by_user_id


async def test_an_offline_sale_sent_by_someone_else_keeps_its_author(client, db_session):
    cashier_id = await _user(db_session, full_name="Ana Cajera")
    sale_id = await _offline_sale(client, sold_by=cashier_id)
    assert await _authors(db_session, sale_id) == (cashier_id, OWNER_ID)

    detail = (await client.get(f"/api/v1/sales/{sale_id}")).json()
    assert detail["created_by_name"] == "Ana Cajera"
    assert detail["synced_by_user_id"] == str(OWNER_ID)
    assert detail["synced_by_name"] == "Dev User"


async def test_a_person_who_left_still_authors_what_they_sold(client, db_session):
    cashier_id = await _user(db_session)
    response = await client.patch(f"/api/v1/users/{cashier_id}/status", json={"is_active": False})
    assert response.status_code == 200, response.text
    sale_id = await _offline_sale(client, sold_by=cashier_id)
    assert await _authors(db_session, sale_id) == (cashier_id, OWNER_ID)


async def test_an_author_from_another_store_is_ignored(client, db_session):
    stranger = await _user(db_session, store_id=await _store(db_session))
    sale_id = await _offline_sale(client, sold_by=stranger)
    assert await _authors(db_session, sale_id) == (OWNER_ID, None)

    sale_id = await _offline_sale(client, sold_by=uuid4())
    assert await _authors(db_session, sale_id) == (OWNER_ID, None)


async def test_a_cashier_without_a_branch_is_not_accepted_as_author(client, db_session):
    cashier_id = await _user(db_session)
    membership_id = (await _memberships(db_session, cashier_id))[STORE_ID].id
    await db_session.execute(delete(MembershipBranchModel).where(MembershipBranchModel.membership_id == membership_id))
    await db_session.commit()
    sale_id = await _offline_sale(client, sold_by=cashier_id)
    assert await _authors(db_session, sale_id) == (OWNER_ID, None)


async def test_the_sender_itself_or_an_old_client_change_nothing(client, db_session):
    assert await _authors(db_session, await _offline_sale(client, sold_by=OWNER_ID)) == (OWNER_ID, None)
    assert await _authors(db_session, await _offline_sale(client)) == (OWNER_ID, None)


# --- Conciliación --------------------------------------------------------------------------


async def _without_mirror_back(session, *statements) -> None:
    """Corre cambios en memberships **sin** el trigger de vuelta de la 068 (simula un error):
    con él, la membresía y users se igualan solos y la conciliación no vería nada."""
    from tests.conftest import IS_SQLITE

    from src.infrastructure.database.models.membership_model import SQLITE_MIRROR_BACK_TRIGGERS_SQL

    if IS_SQLITE:
        for name in ("trg_memberships_mirror_back_insert", "trg_memberships_mirror_back_update"):
            await session.execute(text(f"DROP TRIGGER IF EXISTS {name}"))
    else:
        await session.execute(text("ALTER TABLE memberships DISABLE TRIGGER trg_memberships_mirror_back"))
    for statement in statements:
        await session.execute(statement)
    if IS_SQLITE:
        for sql in SQLITE_MIRROR_BACK_TRIGGERS_SQL:
            await session.execute(text(sql))
    else:
        await session.execute(text("ALTER TABLE memberships ENABLE TRIGGER trg_memberships_mirror_back"))


async def test_reconciliation_finds_every_kind_of_difference(db_session):
    cashier_id = await _user(db_session)
    membership_id = (await _memberships(db_session, cashier_id))[STORE_ID].id
    lonely_store = await _store(db_session, "Sin dueño")

    # Cambios solo en memberships (sin pasar por users ni por el trigger de vuelta).
    await _without_mirror_back(
        db_session,
        delete(MembershipBranchModel).where(MembershipBranchModel.membership_id == membership_id),
        update(MembershipModel).where(MembershipModel.id == membership_id).values(role="manager"),
    )
    # Una membresía más antigua que la de siempre: el negocio por defecto cambiaría.
    await db_session.execute(
        MembershipModel.__table__.insert().values(
            id=uuid4(), user_id=OWNER_ID, store_id=lonely_store, role="cashier", is_active=True,
            created_at=datetime(2020, 1, 1, tzinfo=UTC), updated_at=datetime.now(UTC),
        )
    )
    orphan = await _user(db_session)
    await db_session.execute(delete(MembershipModel).where(MembershipModel.user_id == orphan))
    await db_session.commit()

    report = await reconcile_memberships(db_session)
    counts = {name: check["count"] for name, check in report["checks"].items()}
    assert counts == {
        "missing_membership": 1,
        "different_from_user": 1,
        "home_store_differs": 1,
        # El cajero sin filas y la membresía nueva en la tienda sin dueño.
        "non_owner_without_branch": 2,
        "store_without_active_owner": 1,
    }
    assert report["checks"]["missing_membership"]["sample"] == [str(orphan)]
    assert report["checks"]["home_store_differs"]["sample"] == [str(OWNER_ID)]
    assert report["checks"]["store_without_active_owner"]["sample"] == [str(lonely_store)]
    assert await run_daily_membership_reconciliation(db_session) == report["problems"]


async def test_reconciliation_report_has_no_personal_data(db_session):
    await _user(db_session, full_name="Nombre Secreto")
    text_report = str(await reconcile_memberships(db_session))
    assert "Nombre Secreto" not in text_report
    assert "@local.test" not in text_report
    assert (await db_session.execute(text("SELECT COUNT(*) FROM memberships"))).scalar() >= 2
