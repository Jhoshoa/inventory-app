"""Fase 3c: rol Encargado y personas por sucursal (plan de sucursales §5 y §6.3).

- El Encargado existe solo con Multi-sucursal: la API lo rechaza sin la función.
- Hace lo de su sucursal (caja, stock, anular, reportes) y nada del negocio (personas,
  catálogo, sucursales). No anula ventas de otra sucursal aunque tenga su id.
- El dueño elige en qué sucursales trabaja cada Encargado o Cajero, también al invitar.
"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from src.infrastructure.database.models import MembershipBranchModel, MembershipModel
from src.infrastructure.database.models.branch_model import BranchModel
from tests.integration.test_branch_operations_3a import _at, _open_day, _product, _sell
from tests.integration.test_branches_3b import _grant
from tests.integration.test_memberships import STORE_ID, _act_as, _other_branch, _primary, _user
from tests.integration.test_multi_store_phase2 import sender  # noqa: F401 - fixture

API = "/api/v1"


@pytest.fixture(autouse=True)
def read_membership(monkeypatch):
    """Fase 6b: siempre se lee de las membresías (queda para no tocar cada prueba)."""


@pytest.fixture
def released(monkeypatch):
    """Fase 6b: Multi-sucursal ya no tiene interruptor global (queda para no tocar cada prueba)."""


async def _branches_of(session, user_id: UUID) -> set[UUID]:
    rows = await session.execute(
        select(MembershipBranchModel.branch_id)
        .join(MembershipModel, MembershipModel.id == MembershipBranchModel.membership_id)
        .where(MembershipModel.user_id == user_id, MembershipModel.store_id == STORE_ID)
    )
    return set(rows.scalars())


async def _manager_in(client, session, branch: UUID) -> UUID:
    """Un Encargado que trabaja solo en `branch` (lo arma el dueño por la API)."""
    person = await _user(session)
    assert (await client.patch(f"{API}/users/{person}/role", json={"role": "manager"})).status_code == 200
    moved = await client.put(f"{API}/users/{person}/branches", json={"branch_ids": [str(branch)]})
    assert moved.status_code == 200, moved.text
    return person


# --- El rol Encargado y la función -----------------------------------------------------------


async def test_without_the_feature_nobody_becomes_manager(client, db_session, sender):  # noqa: F811
    person = await _user(db_session)
    refused = await client.patch(f"{API}/users/{person}/role", json={"role": "manager"})
    assert refused.status_code == 403
    assert "Encargado" in refused.json()["detail"]
    invite = await client.post(f"{API}/user-invitations", json={"email": "enc@local.test", "role": "manager"})
    assert invite.status_code == 403
    assert sender.invitations == []
    assert (await client.get(f"{API}/branches")).json()["manager_role"] is False
    # Dueño y Cajero, como siempre.
    assert (await client.patch(f"{API}/users/{person}/role", json={"role": "owner"})).status_code == 200


async def test_with_multi_branch_the_owner_names_a_manager(client, db_session, released):
    await _grant(db_session)
    person = await _user(db_session)
    assert (await client.get(f"{API}/branches")).json()["manager_role"] is True
    changed = await client.patch(f"{API}/users/{person}/role", json={"role": "manager"})
    assert changed.status_code == 200, changed.text
    assert changed.json()["role"] == "manager"
    # Queda en la Principal (como un cajero) hasta que el dueño elija otra.
    assert await _branches_of(db_session, person) == {await _primary(db_session)}
    listed = {u["id"]: u for u in (await client.get(f"{API}/users")).json()["items"]}
    assert listed[str(person)]["branch_ids"] == [str(await _primary(db_session))]


async def test_the_manager_runs_their_branch_and_nothing_else(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=0)
    manager = await _manager_in(client, db_session, centro)
    _act_as(manager)

    # Sin pedir sucursal entra a la suya.
    assert (await client.post(f"{API}/store-day/open")).status_code == 201
    adjusted = await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 4})
    assert adjusted.status_code == 200, adjusted.text
    assert adjusted.json()["stock"] == 4
    sold = await _sell(client, product["id"], 1)
    assert sold.status_code == 201, sold.text
    assert (await client.get(f"{API}/reports/sales")).status_code == 200
    assert (await client.post(f"{API}/sales/{sold.json()['id']}/void", json={"reason": "Error"})).status_code == 200

    # Nada del negocio.
    assert (await client.post(f"{API}/products", json={"name": "X", "price": "1.00"})).status_code == 403
    assert (await client.get(f"{API}/users")).status_code == 403
    assert (await client.post(f"{API}/branches", json={"name": "Otra"})).status_code == 403
    # Ni otra sucursal.
    other = await client.get(f"{API}/products", headers=_at(await _primary(db_session)))
    assert other.status_code == 409
    assert other.json()["code"] == "branch_context_mismatch"


async def test_the_manager_never_voids_a_sale_of_another_branch(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=3)
    await _open_day(client)
    sale = (await _sell(client, product["id"], 1)).json()  # en la Principal
    manager = await _manager_in(client, db_session, centro)
    _act_as(manager)

    refused = await client.post(f"{API}/sales/{sale['id']}/void", json={"reason": "Error"}, headers=_at(centro))
    assert refused.status_code == 403
    assert "otra sucursal" in refused.json()["detail"]


# --- Personas por sucursal ------------------------------------------------------------------


async def test_the_owner_chooses_where_each_person_works(client, db_session):
    centro = await _other_branch(db_session)
    cashier = await _user(db_session)
    both = await client.put(
        f"{API}/users/{cashier}/branches", json={"branch_ids": [str(centro), str(await _primary(db_session))]}
    )
    assert both.status_code == 200, both.text
    # En el orden del negocio: la Principal primero.
    assert both.json()["branch_ids"] == [str(await _primary(db_session)), str(centro)]

    only = await client.put(f"{API}/users/{cashier}/branches", json={"branch_ids": [str(centro)]})
    assert only.status_code == 200
    assert await _branches_of(db_session, cashier) == {centro}
    _act_as(cashier)
    session = (await client.post(f"{API}/session/context", json={"store_id": str(STORE_ID)})).json()["user"]
    assert (session["branch_id"], session["branches_count"], session["branch_is_primary"]) == (str(centro), 1, False)
    # Su próxima petición ya es de Centro.
    assert (await client.get(f"{API}/products", headers=_at(await _primary(db_session)))).status_code == 409
    assert (await client.get(f"{API}/products", headers=_at(centro))).status_code == 200


async def test_branch_choices_are_checked(client, db_session):
    inactive = await _other_branch(db_session, is_active=False)
    cashier = await _user(db_session)
    owner = await _user(db_session, role="owner")
    assert (await client.put(f"{API}/users/{cashier}/branches", json={"branch_ids": []})).status_code == 422
    assert (await client.put(f"{API}/users/{cashier}/branches", json={"branch_ids": [str(inactive)]})).status_code == 400
    assert (await client.put(f"{API}/users/{cashier}/branches", json={"branch_ids": [str(uuid4())]})).status_code == 400
    owner_refused = await client.put(
        f"{API}/users/{owner}/branches", json={"branch_ids": [str(await _primary(db_session))]}
    )
    assert owner_refused.status_code == 409
    assert (await client.put(f"{API}/users/{uuid4()}/branches", json={"branch_ids": [str(inactive)]})).status_code == 404
    # Nada cambió.
    assert await _branches_of(db_session, cashier) == {await _primary(db_session)}


async def test_a_deactivated_branch_is_kept_but_not_listed(client, db_session):
    centro = await _other_branch(db_session)
    cashier = await _user(db_session)
    await client.put(
        f"{API}/users/{cashier}/branches", json={"branch_ids": [str(await _primary(db_session)), str(centro)]}
    )
    branch = await db_session.get(BranchModel, centro)
    branch.is_active = False
    await db_session.commit()
    listed = {u["id"]: u for u in (await client.get(f"{API}/users")).json()["items"]}
    assert listed[str(cashier)]["branch_ids"] == [str(await _primary(db_session))]
    # Elegir otra cosa no le quita la desactivada (si vuelve, vuelve a trabajar ahí).
    await client.put(f"{API}/users/{cashier}/branches", json={"branch_ids": [str(await _primary(db_session))]})
    assert centro in await _branches_of(db_session, cashier)


# --- Invitar a una sucursal -----------------------------------------------------------------


async def _accept_new(client, token: str):
    return await client.post(
        f"{API}/user-invitations/accept", json={"token": token, "full_name": "Nueva", "password": "Correcta1!"}
    )


async def test_an_invitation_takes_the_person_to_its_branches(client, db_session, sender):  # noqa: F811
    centro = await _other_branch(db_session)
    created = await client.post(
        f"{API}/user-invitations", json={"email": "nueva@local.test", "role": "cashier", "branch_ids": [str(centro)]}
    )
    assert created.status_code == 201, created.text
    assert created.json()["branch_ids"] == [str(centro)]
    listed = (await client.get(f"{API}/user-invitations")).json()["items"]
    assert listed[0]["branch_ids"] == [str(centro)]

    token = created.json()["dev_invite_url"].rsplit("/", 1)[1]
    accepted = await _accept_new(client, token)
    assert accepted.status_code == 200, accepted.text
    person = UUID(accepted.json()["user"]["id"])
    assert await _branches_of(db_session, person) == {centro}


async def test_an_invitation_without_branches_stays_as_always(client, db_session, sender):  # noqa: F811
    await _other_branch(db_session)
    created = await client.post(f"{API}/user-invitations", json={"email": "otra@local.test"})
    assert created.json()["branch_ids"] == []
    person = UUID((await _accept_new(client, created.json()["dev_invite_url"].rsplit("/", 1)[1])).json()["user"]["id"])
    assert await _branches_of(db_session, person) == {await _primary(db_session)}


async def test_an_invitation_to_a_branch_that_closed_lands_in_the_primary(client, db_session, sender):  # noqa: F811
    centro = await _other_branch(db_session)
    created = await client.post(
        f"{API}/user-invitations", json={"email": "tarde@local.test", "branch_ids": [str(centro)]}
    )
    branch = await db_session.get(BranchModel, centro)
    branch.is_active = False
    await db_session.commit()
    person = UUID((await _accept_new(client, created.json()["dev_invite_url"].rsplit("/", 1)[1])).json()["user"]["id"])
    assert await _branches_of(db_session, person) == {await _primary(db_session)}


async def test_an_invitation_to_an_inactive_branch_is_refused_before_any_email(client, db_session, sender):  # noqa: F811
    inactive = await _other_branch(db_session, is_active=False)
    response = await client.post(
        f"{API}/user-invitations", json={"email": "x@local.test", "branch_ids": [str(inactive)]}
    )
    assert response.status_code == 400
    assert sender.invitations == []


async def test_an_owner_invitation_ignores_branches(client, db_session, sender):  # noqa: F811
    centro = await _other_branch(db_session)
    created = await client.post(
        f"{API}/user-invitations", json={"email": "duena@local.test", "role": "owner", "branch_ids": [str(centro)]}
    )
    assert created.status_code == 201
    assert created.json()["branch_ids"] == []


async def test_an_existing_account_joins_in_the_invited_branch(client, db_session, sender):  # noqa: F811
    from tests.integration.test_multi_store_phase2 import _email, _store

    centro = await _other_branch(db_session)
    other = await _store(db_session, "Tienda B")
    person = await _user(db_session, "owner", store_id=other)
    created = await client.post(
        f"{API}/user-invitations", json={"email": await _email(db_session, person), "branch_ids": [str(centro)]}
    )
    token = created.json()["dev_invite_url"].rsplit("/", 1)[1]
    _act_as(person)
    accepted = await client.post(f"{API}/user-invitations/accept-existing", json={"token": token})
    assert accepted.status_code == 200, accepted.text
    assert await _branches_of(db_session, person) == {centro}
