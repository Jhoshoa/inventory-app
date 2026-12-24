"""Fase 3b: crear sucursales y elegir la activa (plan de sucursales §6.2, §6.4).

- Crear y volver a activar piden la función Multi-sucursal (global y tienda) y respetan
  su límite de sucursales activas. La API lo rechaza, no solo la pantalla.
- Editar no pide la función. Desactivar: nunca la Principal, sin stock, sin caja abierta.
- El login dice el nombre de la sucursal y cuántas tiene la persona; renovar mantiene la
  sucursal del equipo; cambiar de sucursal no cierra sesión.
- Sin la función y con una sucursal, nada cambia.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models import MembershipBranchModel, MembershipModel
from src.infrastructure.database.models.store_feature_model import StoreFeatureModel
from tests.integration.test_auth_supabase_flows import supabase  # noqa: F401 - fixture
from tests.integration.test_memberships import STORE_ID, _act_as, _other_branch, _primary, _user
from tests.integration.test_multi_store_phase2 import _email, _login, _refresh

API = "/api/v1"


@pytest.fixture(autouse=True)
def read_membership(monkeypatch):
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")


async def _grant(session, *, limit: int | None = 3, enabled: bool = True, expires_at=None, monkeypatch=None) -> None:
    session.add(
        StoreFeatureModel(
            store_id=STORE_ID, feature="multi_branch", enabled=enabled, limit_value=limit, expires_at=expires_at
        )
    )
    await session.commit()


@pytest.fixture
def released(monkeypatch):
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)


async def _create(client, name: str = "Centro", **extra):
    return await client.post(f"{API}/branches", json={"name": name, **extra})


# --- Crear y el límite ---------------------------------------------------------------------


async def test_without_the_feature_a_branch_cannot_be_created(client, db_session, monkeypatch):
    # Interruptor global apagado aunque la tienda tenga la fila.
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", False)
    await _grant(db_session)
    assert (await _create(client)).status_code == 403
    # Encendido, pero la tienda no la tiene.
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)
    row = (await db_session.execute(select(StoreFeatureModel))).scalar_one()
    await db_session.delete(row)
    await db_session.commit()
    response = await _create(client)
    assert response.status_code == 403
    assert "Multi-sucursal" in response.json()["detail"]


async def test_an_expired_trial_cannot_create_branches(client, db_session, released):
    await _grant(db_session, expires_at=datetime.now(UTC) - timedelta(days=1))
    assert (await _create(client)).status_code == 403


async def test_the_owner_creates_branches_up_to_the_limit(client, db_session, released):
    await _grant(db_session, limit=2)
    created = await _create(client, "Centro", address="Av. Busch 120", phone="70011122")
    assert created.status_code == 201, created.text
    body = created.json()
    assert (body["name"], body["is_primary"], body["is_active"], body["address"]) == ("Centro", False, True, "Av. Busch 120")

    over = await _create(client, "Norte")
    assert over.status_code == 409
    assert over.json()["code"] == "branch_limit"
    assert "hasta 2" in over.json()["detail"]


async def test_no_limit_means_no_cap_and_names_are_unique(client, db_session, released):
    await _grant(db_session, limit=None)
    for name in ("Centro", "Norte", "Sur"):
        assert (await _create(client, name)).status_code == 201
    duplicate = await _create(client, "centro")
    assert duplicate.status_code == 409
    assert (await _create(client, "   ")).status_code == 400


async def test_only_the_owner_manages_branches(client, db_session, released):
    await _grant(db_session)
    branch = (await _create(client)).json()
    cashier = await _user(db_session)
    _act_as(cashier)
    assert (await _create(client, "Otra")).status_code == 403
    assert (await client.patch(f"{API}/branches/{branch['id']}", json={"name": "X"})).status_code == 403
    assert (await client.post(f"{API}/branches/{branch['id']}/deactivate")).status_code == 403


# --- Lista ---------------------------------------------------------------------------------


async def test_the_list_shows_each_person_their_branches(client, db_session, released):
    await _grant(db_session)
    centro = (await _create(client, "Centro")).json()

    owner = (await client.get(f"{API}/branches")).json()
    assert [b["name"] for b in owner["items"]] == ["Principal", "Centro"]
    assert owner["can_manage"] is True
    assert owner["multi_branch"] == {"active": True, "limit": 3}
    assert owner["items"][1]["today"] == {"day_open": False, "sales_total": "0", "sales_count": 0, "people": 0}

    # Un cajero (con la Principal) ve solo las suyas, sin "hoy".
    cashier = await _user(db_session)
    _act_as(cashier)
    listed = (await client.get(f"{API}/branches")).json()
    assert [b["name"] for b in listed["items"]] == ["Principal"]
    assert listed["can_manage"] is False
    assert listed["items"][0]["today"] is None
    assert centro["id"] not in {b["id"] for b in listed["items"]}


# --- Editar, desactivar, activar -----------------------------------------------------------


async def test_editing_does_not_need_the_feature(client, db_session):
    primary = await _primary(db_session)
    edited = await client.patch(f"{API}/branches/{primary}", json={"name": "Casa matriz", "phone": "70000000"})
    assert edited.status_code == 200, edited.text
    assert (edited.json()["name"], edited.json()["is_primary"]) == ("Casa matriz", True)


async def test_the_primary_can_never_be_deactivated(client, db_session):
    primary = await _primary(db_session)
    response = await client.post(f"{API}/branches/{primary}/deactivate")
    assert response.status_code == 409
    assert "Principal" in response.json()["detail"]


async def test_a_branch_with_stock_or_an_open_day_stays_active(client, db_session, released):
    await _grant(db_session)
    branch = UUID((await _create(client)).json()["id"])
    at = {"X-Branch-Id": str(branch)}
    product = (await client.post(f"{API}/products", json={"name": "Té", "price": "2.00", "stock": 3}, headers=at)).json()

    with_stock = await client.post(f"{API}/branches/{branch}/deactivate")
    assert (with_stock.status_code, with_stock.json()["code"], with_stock.json()["units"]) == (409, "branch_has_stock", 3)

    await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": -3}, headers=at)
    assert (await client.post(f"{API}/store-day/open", headers=at)).status_code == 201
    open_day = await client.post(f"{API}/branches/{branch}/deactivate")
    assert open_day.status_code == 409
    assert "caja" in open_day.json()["detail"]

    assert (await client.post(f"{API}/store-day/close", json={"counted_cash_amount": "0"}, headers=at)).status_code == 200
    done = await client.post(f"{API}/branches/{branch}/deactivate")
    assert done.status_code == 200, done.text
    assert done.json()["is_active"] is False

    # Una pestaña que todavía la usa no guarda nada ahí.
    stale = await client.get(f"{API}/products", headers=at)
    assert stale.status_code == 409
    assert stale.json()["code"] == "branch_context_mismatch"


async def test_someone_who_only_works_in_a_branch_keeps_it_active(client, db_session, released):
    await _grant(db_session)
    branch = UUID((await _create(client)).json()["id"])
    cashier = await _user(db_session)
    membership = (
        await db_session.execute(select(MembershipModel).where(MembershipModel.user_id == cashier))
    ).scalar_one()
    for row in (await db_session.execute(select(MembershipBranchModel).where(MembershipBranchModel.membership_id == membership.id))).scalars():
        await db_session.delete(row)
    db_session.add(MembershipBranchModel(membership_id=membership.id, branch_id=branch, store_id=STORE_ID))
    await db_session.commit()

    response = await client.post(f"{API}/branches/{branch}/deactivate")
    assert response.status_code == 409
    assert "1 persona" in response.json()["detail"]


async def test_reactivating_respects_the_feature_and_the_limit(client, db_session, released, monkeypatch):
    await _grant(db_session, limit=2)
    branch = (await _create(client)).json()
    assert (await client.post(f"{API}/branches/{branch['id']}/deactivate")).status_code == 200
    assert (await _create(client, "Norte")).status_code == 201  # ocupa el lugar
    assert (await client.post(f"{API}/branches/{branch['id']}/activate")).status_code == 409

    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", False)
    assert (await client.post(f"{API}/branches/{branch['id']}/activate")).status_code == 403


# --- Sesión: con qué sucursal se entra y cambiar -------------------------------------------


async def test_login_says_the_branch_and_how_many_the_person_has(client, supabase, db_session):  # noqa: F811
    owner = await _user(db_session, role="owner")
    user = (await _login(client, supabase, db_session, owner)).json()["user"]
    assert (user["branch_name"], user["branches_count"], user["branch_is_primary"]) == ("Principal", 1, True)

    other = await _other_branch(db_session)
    user = (await _login(client, supabase, db_session, owner)).json()["user"]
    assert user["branches_count"] == 2
    assert user["branch_id"] == str(await _primary(db_session))
    assert other


async def test_refresh_keeps_the_branch_of_this_device(client, supabase, db_session):  # noqa: F811
    owner = await _user(db_session, role="owner")
    other = await _other_branch(db_session)
    supabase.refresh_result = None
    from tests.integration.test_multi_store_phase2 import _auth_session

    supabase.refresh_result = _auth_session(owner, await _email(db_session, owner), STORE_ID)
    kept = await client.post(
        f"{API}/auth/refresh", json={"refresh_token": "r"}, headers={"X-Store-Id": str(STORE_ID), "X-Branch-Id": str(other)}
    )
    assert kept.status_code == 200, kept.text
    assert kept.json()["user"]["branch_id"] == str(other)

    # Una sucursal que ya no está: entra a la de siempre (no corta la sesión).
    gone = await client.post(
        f"{API}/auth/refresh", json={"refresh_token": "r"}, headers={"X-Branch-Id": str(uuid4())}
    )
    assert gone.status_code == 200, gone.text
    assert gone.json()["user"]["branch_id"] == str(await _primary(db_session))

    plain = await _refresh(client, supabase, db_session, owner, STORE_ID)
    assert plain.json()["user"]["branch_id"] == str(await _primary(db_session))


async def test_switching_branch_returns_the_new_session(client, db_session):
    owner = await _user(db_session, role="owner")
    other = await _other_branch(db_session)
    _act_as(owner)
    switched = await client.post(f"{API}/session/context", json={"store_id": str(STORE_ID), "branch_id": str(other)})
    assert switched.status_code == 200, switched.text
    user = switched.json()["user"]
    assert (user["branch_id"], user["branches_count"]) == (str(other), 2)

    # Una sucursal donde no trabaja no se cambia por otra en silencio.
    cashier = await _user(db_session)
    _act_as(cashier)
    refused = await client.post(f"{API}/session/context", json={"store_id": str(STORE_ID), "branch_id": str(other)})
    assert refused.status_code == 409
    plain = await client.post(f"{API}/session/context", json={"store_id": str(STORE_ID)})
    assert plain.json()["user"]["branch_id"] == str(await _primary(db_session))


async def test_public_orders_still_work_with_two_branches(client, db_session):
    # Sin sucursal en la petición y con dos activas: el pedido va a la Principal (hasta
    # que se elija dónde retirar, Fase 3d) en vez de fallar.
    from src.infrastructure.database.models.storefront_request_model import StorefrontRequestModel
    from tests.integration.test_storefront_orders import CUSTOMER, ORDERS_URL, _create_product, _enable_storefront

    await _other_branch(db_session)
    await _enable_storefront(client)
    hammer = await _create_product(client)
    response = await client.post(ORDERS_URL, json={**CUSTOMER, "items": [{"product_id": hammer, "quantity": 1}]})
    assert response.status_code == 201, response.text
    order = await db_session.get(StorefrontRequestModel, UUID(response.json()["id"]))
    assert order.branch_id == await _primary(db_session)
    assert (await client.get(f"{API}/storefront-requests")).json()["total"] == 1


@pytest.mark.skipif(
    __import__("tests.conftest", fromlist=["IS_SQLITE"]).IS_SQLITE, reason="el bloqueo de fila es de Postgres"
)
async def test_two_creations_at_once_never_pass_the_limit(db_session, monkeypatch):
    """Dos altas a la vez (dos pestañas): la fila del negocio bloqueada deja pasar una."""
    import asyncio

    from sqlalchemy.ext.asyncio import async_sessionmaker

    from src.application.exceptions import ConflictError
    from src.application.use_cases.branches.manage_branches import BranchInput, ManageBranchesUseCase
    from types import SimpleNamespace
    from src.infrastructure.database.models.branch_model import BranchModel
    from src.infrastructure.database.repositories.branch_repository import BranchRepository

    factory = async_sessionmaker(db_session.bind, expire_on_commit=False)
    feature = SimpleNamespace(active=True, limit=2)  # lo que el caso de uso lee de FeatureState
    first_locked = asyncio.Event()

    async def create(name: str, hold: bool):
        async with factory() as session:
            repo = BranchRepository(session)
            use_case = ManageBranchesUseCase(repo)
            if hold:
                # Ya contó (con el bloqueo tomado): deja pasar a la otra y tarda en crear.
                original = repo.count_active

                async def count_and_wait(store_id):
                    count = await original(store_id)
                    first_locked.set()
                    await asyncio.sleep(0.3)
                    return count

                repo.count_active = count_and_wait
            else:
                await asyncio.wait_for(first_locked.wait(), 10)
            try:
                await use_case.create(STORE_ID, BranchInput(name=name), feature)
                await session.commit()
                return "ok"
            except ConflictError:
                await session.rollback()
                return "limit"

    results = await asyncio.gather(create("Norte", True), create("Sur", False))
    assert sorted(results) == ["limit", "ok"]
    active = (
        await db_session.execute(select(BranchModel).where(BranchModel.store_id == STORE_ID, BranchModel.is_active.is_(True)))
    ).scalars().all()
    assert len(active) == 2
