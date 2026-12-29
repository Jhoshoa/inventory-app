"""Invitar a alguien que ya tiene su propia tienda (Fase 2), como pasa en producción:

- La tienda que invita está pagada; la de la persona invitada, sin pago (modo consulta).
- La persona se une con su cuenta de siempre (contraseña o la sesión abierta, también la de
  Google), sin crear otra; su tienda sigue igual.
- El correo de la cuenta puede tener mayúsculas (así se escribió al registrarse): la
  invitación (siempre en minúsculas) igual la encuentra.
"""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import update

from src.config.settings import settings
from src.infrastructure.database.models import StoreModel, UserModel
from tests.integration.test_auth_supabase_flows import supabase  # noqa: F401 - fixture
from tests.integration.test_memberships import STORE_ID, _act_as, _memberships, _store, _user
from tests.integration.test_multi_store_phase2 import (  # noqa: F401 - fixture
    _email,
    _invite,
    _token,
    _with_password,
    sender,
)

API = "/api/v1"


@pytest.fixture
def read_only_mode(monkeypatch):
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)


async def _unpaid(session, store_id) -> None:
    await session.execute(
        update(StoreModel)
        .where(StoreModel.id == store_id)
        .values(subscription_status="trial", trial_expires_at=datetime.now(UTC) - timedelta(days=3))
    )
    await session.commit()


async def _set_email(session, user_id, email: str) -> None:
    await session.execute(update(UserModel).where(UserModel.id == user_id).values(email=email))
    await session.commit()


async def _brother(session, email: str | None = None):
    """Dueño de su propia tienda, que quedó sin pago."""
    store = await _store(session, "Tienda del hermano")
    person = await _user(session, "owner", store_id=store)
    await _with_password(session, person)
    if email:
        await _set_email(session, person, email)
    await _unpaid(session, store)
    return store, person


async def test_owner_of_an_unpaid_store_joins_a_paid_one_with_his_password(client, db_session, sender, read_only_mode):  # noqa: F811
    store, person = await _brother(db_session)
    created = await _invite(client, await _email(db_session, person))
    assert created.status_code == 201, created.text
    token = _token(created)
    assert (await client.get(f"{API}/user-invitations/preview/{token}")).json()["existing_account"] is True

    joined = await client.post(f"{API}/user-invitations/accept-with-password", json={"token": token, "password": "Correcta1!"})
    assert joined.status_code == 200, joined.text
    assert joined.json()["user"]["store_id"] == str(STORE_ID)
    memberships = await _memberships(db_session, person)
    assert (memberships[STORE_ID].role, memberships[store].role) == ("cashier", "owner")


async def test_owner_of_an_unpaid_store_joins_with_the_session_he_has_open(client, db_session, sender, read_only_mode):  # noqa: F811
    _store_id, person = await _brother(db_session)
    token = _token(await _invite(client, await _email(db_session, person)))
    _act_as(person)
    joined = await client.post(f"{API}/user-invitations/accept-existing", json={"token": token})
    assert joined.status_code == 200, joined.text
    assert joined.json()["user"]["store_id"] == str(STORE_ID)


async def test_an_account_saved_with_capitals_is_found_by_the_invitation(client, db_session, sender, read_only_mode):  # noqa: F811
    store, person = await _brother(db_session, email="Hermano.Quispe@Local.test")
    created = await _invite(client, "hermano.quispe@local.test")
    assert created.status_code == 201, created.text
    assert sender.invitations[-1]["existing_account"] is True
    token = _token(created)
    assert (await client.get(f"{API}/user-invitations/preview/{token}")).json()["existing_account"] is True

    # Crear otra cuenta con ese correo sigue sin poder (sería la misma persona dos veces).
    twice = await client.post(f"{API}/user-invitations/accept", json={"token": token, "full_name": "Otra", "password": "Correcta1!"})
    assert twice.status_code == 409

    joined = await client.post(f"{API}/user-invitations/accept-with-password", json={"token": token, "password": "Correcta1!"})
    assert joined.status_code == 200, joined.text
    assert STORE_ID in await _memberships(db_session, person)

    # Con la sesión abierta (p. ej. Google, que da el correo en minúsculas) también.
    other_store, other = await _brother(db_session, email="Prima@Local.test")
    token = _token(await _invite(client, "prima@local.test"))
    _act_as(other)
    joined = await client.post(f"{API}/user-invitations/accept-existing", json={"token": token})
    assert joined.status_code == 200, joined.text


async def test_like_production_unpaid_owner_joins_with_password_and_enters_the_paid_store(
    client, db_session, sender, read_only_mode, monkeypatch  # noqa: F811
):
    """Sin DEBUG (como en producción): la contraseña la revisa Supabase y la tienda se elige
    de verdad. Entra a la tienda pagada y puede vender ahí aunque la suya esté sin pago."""
    from src.presentation.api.v1 import user_invitations
    from tests.integration.test_auth_supabase_flows import FakeSupabase
    from tests.integration.test_multi_store_phase2 import _auth_session

    store, person = await _brother(db_session)
    email = await _email(db_session, person)
    token = _token(await _invite(client, email))

    fake = FakeSupabase()
    fake.sign_in_result = _auth_session(person, email, store)
    monkeypatch.setattr(user_invitations, "get_supabase_client", lambda: fake)
    monkeypatch.setattr(settings, "DEBUG", False)
    joined = await client.post(f"{API}/user-invitations/accept-with-password", json={"token": token, "password": "Correcta1!"})
    assert joined.status_code == 200, joined.text
    assert joined.json()["user"]["store_id"] == str(STORE_ID)

    _act_as(person)
    here = await client.post(
        f"{API}/products", json={"name": "Arroz", "price": "10.00", "stock": 5}, headers={"X-Store-Id": str(STORE_ID)}
    )
    assert here.status_code != 402, here.text


# --- Con Google -----------------------------------------------------------------------------

def _google(monkeypatch, email: str, user_id=None):
    from types import SimpleNamespace
    from uuid import uuid4

    from src.presentation.api.v1 import auth as auth_api

    user = SimpleNamespace(id=str(user_id or uuid4()), email=email, user_metadata={"full_name": "Hermano"})

    class FakeAuth:
        def exchange_code_for_session(self, _params):
            return SimpleNamespace(session=SimpleNamespace(access_token="tok", refresh_token="ref"), user=user)

    monkeypatch.setattr(auth_api, "get_supabase_client", lambda: SimpleNamespace(auth=FakeAuth()))
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "ENVIRONMENT", "test")
    return user


async def _stores(session) -> int:
    from sqlalchemy import func, select

    return await session.scalar(select(func.count()).select_from(StoreModel))


async def test_google_from_the_invitation_joins_an_existing_account(client, db_session, sender, read_only_mode, monkeypatch):  # noqa: F811
    store, person = await _brother(db_session)
    email = await _email(db_session, person)
    token = _token(await _invite(client, email))
    _google(monkeypatch, email, user_id=person)

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "invite_token": token})
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["access_token"], body["user"]["store_id"], body["user"]["role"]) == ("tok", str(STORE_ID), "cashier")
    memberships = await _memberships(db_session, person)
    assert (memberships[STORE_ID].role, memberships[store].role) == ("cashier", "owner")


async def test_google_from_the_invitation_creates_the_account_in_that_store(client, db_session, sender, monkeypatch):  # noqa: F811
    from sqlalchemy import select

    email = "nueva.cajera@gmail.test"
    token = _token(await _invite(client, email))
    before = await _stores(db_session)
    google = _google(monkeypatch, email)

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "invite_token": token})
    assert response.status_code == 200, response.text
    assert (response.json()["user"]["store_id"], response.json()["user"]["role"]) == (str(STORE_ID), "cashier")
    assert await _stores(db_session) == before  # sin tienda propia
    from uuid import UUID

    assert set(await _memberships(db_session, UUID(google.id))) == {STORE_ID}
    from src.infrastructure.database.models.user_invitation_model import UserInvitationModel

    db_session.expire_all()
    invitation = (await db_session.execute(select(UserInvitationModel))).scalars().one()
    assert (invitation.status, str(invitation.accepted_by_user_id)) == ("accepted", google.id)


async def test_google_with_another_email_cannot_use_the_invitation(client, db_session, sender, monkeypatch):  # noqa: F811
    token = _token(await _invite(client, "invitada@gmail.test"))
    before = await _stores(db_session)
    _google(monkeypatch, "otra.persona@gmail.test")

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "invite_token": token})
    assert response.status_code == 403
    assert "otro correo" in response.json()["detail"]
    assert await _stores(db_session) == before
    assert (await client.get(f"{API}/user-invitations/preview/{token}")).json()["status"] == "pending"


async def test_google_with_a_used_invitation_says_so(client, db_session, sender, monkeypatch):  # noqa: F811
    email = "usada@gmail.test"
    token = _token(await _invite(client, email))
    _google(monkeypatch, email)
    assert (await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "invite_token": token})).status_code == 200
    _google(monkeypatch, email)
    again = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "invite_token": token})
    assert again.status_code == 409


@pytest.mark.parametrize("app", [False, True])
async def test_plain_google_login_of_someone_invited_joins_instead_of_creating_a_store(  # noqa: F811
    client, db_session, sender, monkeypatch, app  # noqa: F811
):
    """Tocó "Entrar con Google" (web o app) en vez del enlace: entra a la tienda que lo invitó."""
    email = f"invitado-{int(app)}@gmail.test"
    await _invite(client, email)
    before = await _stores(db_session)
    _google(monkeypatch, email)

    body = {"code": "c", "client": "app"} if app else {"code": "c"}
    response = await client.post(f"{API}/auth/oauth/callback", json=body)
    assert response.status_code == 200, response.text
    assert (response.json()["user"]["store_id"], response.json()["user"]["role"]) == (str(STORE_ID), "cashier")
    assert await _stores(db_session) == before


async def test_plain_google_login_of_an_existing_owner_is_unchanged_by_pending_invitations(
    client, db_session, sender, monkeypatch, read_only_mode  # noqa: F811
):
    store, person = await _brother(db_session)
    email = await _email(db_session, person)
    await _invite(client, email)
    _google(monkeypatch, email, user_id=person)

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c"})
    assert response.status_code == 200, response.text
    assert response.json()["user"]["store_id"] == str(store)  # su tienda; la invitación sigue pendiente
    assert STORE_ID not in await _memberships(db_session, person)
