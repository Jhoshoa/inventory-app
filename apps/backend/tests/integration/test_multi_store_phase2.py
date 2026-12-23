"""Fase 2: una persona en varios negocios (plan de sucursales §6.1-6.3).

- Entrar: la última tienda elegida; si nunca eligió, la de siempre. Se salta una tienda
  donde ya no trabaja o bloqueada si tiene otra. Con una sola, todo igual que antes.
- Renovar la sesión nunca cambia de tienda (la del equipo, `X-Store-Id`), aunque en otro
  equipo se haya elegido otra.
- Cada petición usa el rol de la tienda pedida: dueño en una y cajero en otra no mezcla
  permisos.
- `GET /me/memberships` y `POST /session/context`: ver y cambiar de tienda sin cerrar
  sesión, también desde una tienda bloqueada.
- Invitar a una cuenta que ya existe: acepta entrando con su cuenta; queda en la tienda
  nueva sin tocar las otras.
- Personas: rol y estado son de cada tienda. Dar de baja en una no afecta a otra, y lo viejo
  (`users`) solo sigue a la membresía para quien está en un único negocio.
"""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, update

from src.config.settings import settings
from src.infrastructure.database.membership_reconciliation import reconcile_memberships
from src.infrastructure.database.models import MembershipModel, StoreModel, UserModel
from src.infrastructure.database.models.user_invitation_model import UserInvitationModel
from src.infrastructure.database.queries.platform_queries import PlatformQueries
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.infrastructure.services.email.templates import invitation_email
from src.main import app
from src.presentation import dependencies
from tests.integration.test_auth_supabase_flows import make_jwt, supabase  # noqa: F401 - fixture
from tests.integration.test_memberships import (
    OWNER_ID,
    STORE_ID,
    _act_as,
    _branches_of,
    _memberships,
    _primary,
    _store,
    _user,
)

API = "/api/v1"


@pytest.fixture(autouse=True)
def read_membership(monkeypatch):
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")


class RecordingSender:
    enabled = True

    def __init__(self):
        self.invitations: list[dict] = []

    async def send_invitation(self, **kwargs) -> None:
        self.invitations.append(kwargs)


@pytest.fixture
def sender():
    fake = RecordingSender()
    app.dependency_overrides[dependencies.get_email_sender] = lambda: fake
    return fake


async def _email(session, user_id: UUID) -> str:
    session.expire_all()
    return (await session.get(UserModel, user_id)).email


async def _join(session, user_id: UUID, store_id: UUID, role: str = "cashier", **values) -> None:
    """Membresía en otra tienda (lo que deja aceptar una invitación)."""
    from src.infrastructure.database.repositories.membership_repository import MembershipRepository

    await MembershipRepository(session).add(user_id, store_id, role, last_used_at=values.get("last_used_at"))
    if values.get("is_active") is False:
        await session.execute(
            update(MembershipModel)
            .where(MembershipModel.user_id == user_id, MembershipModel.store_id == store_id)
            .values(is_active=False)
        )
    await session.commit()


async def _use(session, user_id: UUID, store_id: UUID, minutes_ago: int = 0) -> None:
    await session.execute(
        update(MembershipModel)
        .where(MembershipModel.user_id == user_id, MembershipModel.store_id == store_id)
        .values(last_used_at=datetime.now(UTC) - timedelta(minutes=minutes_ago))
    )
    await session.commit()


async def _block(session, store_id: UUID) -> None:
    await session.execute(update(StoreModel).where(StoreModel.id == store_id).values(access_status="blocked"))
    await session.commit()


def _auth_session(user_id: UUID, email: str, home_store: UUID):
    return SimpleNamespace(
        session=SimpleNamespace(access_token=make_jwt(), refresh_token="refresh-nuevo"),
        user=SimpleNamespace(
            id=str(user_id),
            email=email,
            user_metadata={"store_id": str(home_store), "store_name": "x", "full_name": "P", "role": "cashier"},
        ),
    )


async def _login(client, supabase, session, user_id: UUID, home_store: UUID = STORE_ID):  # noqa: F811
    email = await _email(session, user_id)
    supabase.sign_in_result = _auth_session(user_id, email, home_store)
    return await client.post(f"{API}/auth/login", json={"email": email, "password": "Correcta1!"})


async def _refresh(client, supabase, session, user_id: UUID, store: UUID | None, home_store: UUID = STORE_ID):  # noqa: F811
    supabase.refresh_result = _auth_session(user_id, await _email(session, user_id), home_store)
    headers = {"X-Store-Id": str(store)} if store else {}
    return await client.post(f"{API}/auth/refresh", json={"refresh_token": "r"}, headers=headers)


# --- Con qué tienda se entra -------------------------------------------------------------------


async def test_one_store_enters_as_always(client, supabase, db_session):  # noqa: F811
    cashier = await _user(db_session)
    response = await _login(client, supabase, db_session, cashier)
    assert response.status_code == 200, response.text
    user = response.json()["user"]
    assert (user["store_id"], user["role"], user["stores_count"]) == (str(STORE_ID), "cashier", 1)
    assert user["branch_id"] == str(await _primary(db_session))


async def test_legacy_mode_does_not_change_the_login(client, supabase, db_session, monkeypatch):  # noqa: F811
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "legacy")
    cashier = await _user(db_session)
    other = await _store(db_session)
    await _join(db_session, cashier, other, "owner", last_used_at=datetime.now(UTC))
    user = (await _login(client, supabase, db_session, cashier)).json()["user"]
    assert (user["store_id"], user["role"]) == (str(STORE_ID), "cashier")
    assert "stores_count" not in user


async def test_two_stores_enter_the_home_store_until_another_is_chosen(client, supabase, db_session):  # noqa: F811
    person = await _user(db_session)
    other = await _store(db_session, "Tienda B")
    await _join(db_session, person, other, "owner")

    user = (await _login(client, supabase, db_session, person)).json()["user"]
    assert (user["store_id"], user["role"], user["stores_count"]) == (str(STORE_ID), "cashier", 2)

    await _use(db_session, person, other)
    user = (await _login(client, supabase, db_session, person)).json()["user"]
    assert (user["store_id"], user["store_name"], user["role"]) == (str(other), "Tienda B", "owner")
    assert user["branch_id"] == str(await _primary(db_session, other))


async def test_refresh_keeps_the_store_of_this_device(client, supabase, db_session):  # noqa: F811
    person = await _user(db_session)
    other = await _store(db_session)
    await _join(db_session, person, other, "owner")
    await _use(db_session, person, other)  # elegida en otro equipo

    kept = await _refresh(client, supabase, db_session, person, STORE_ID)
    assert kept.status_code == 200, kept.text
    assert kept.json()["user"]["store_id"] == str(STORE_ID)
    # Una sesión de antes (sin cabecera): la última elegida.
    assert (await _refresh(client, supabase, db_session, person, None)).json()["user"]["store_id"] == str(other)


async def test_refresh_moves_to_another_store_when_this_one_is_gone(client, supabase, db_session):  # noqa: F811
    person = await _user(db_session)
    other = await _store(db_session)
    await _join(db_session, person, other, "cashier", is_active=False)
    # Baja en B: renovar con la cabecera de B no deja a la persona afuera, vuelve a la suya.
    response = await _refresh(client, supabase, db_session, person, other)
    assert response.status_code == 200, response.text
    assert response.json()["user"]["store_id"] == str(STORE_ID)
    # Una tienda que no es de la persona tampoco: se ignora.
    response = await _refresh(client, supabase, db_session, person, uuid4())
    assert response.json()["user"]["store_id"] == str(STORE_ID)


async def test_blocked_or_left_store_is_skipped_if_there_is_another(client, supabase, db_session):  # noqa: F811
    person = await _user(db_session)
    other = await _store(db_session)
    await _join(db_session, person, other, "owner")
    await _use(db_session, person, other)
    await _block(db_session, other)
    user = (await _login(client, supabase, db_session, person)).json()["user"]
    assert user["store_id"] == str(STORE_ID)

    # Sin ninguna tienda abierta: el mismo mensaje de siempre.
    await _block(db_session, STORE_ID)
    response = await _login(client, supabase, db_session, person)
    assert response.status_code == 401
    assert response.json()["detail"] == "Tu cuenta ha sido suspendida. Contacta a soporte."


async def test_left_the_home_store_but_works_in_another(client, supabase, db_session):  # noqa: F811
    person = await _user(db_session)
    other = await _store(db_session)
    await _join(db_session, person, other, "cashier")
    _act_as(OWNER_ID)
    assert (await client.patch(f"{API}/users/{person}/status", json={"is_active": False})).status_code == 200

    user = (await _login(client, supabase, db_session, person)).json()["user"]
    assert user["store_id"] == str(other)
    # La cuenta sigue activa: la baja fue solo en la tienda de siempre.
    db_session.expire_all()
    assert (await db_session.get(UserModel, person)).is_active is True


async def test_someone_who_left_every_store_cannot_enter(client, supabase, db_session):  # noqa: F811
    person = await _user(db_session)
    _act_as(OWNER_ID)
    assert (await client.patch(f"{API}/users/{person}/status", json={"is_active": False})).status_code == 200
    response = await _login(client, supabase, db_session, person)
    assert (response.status_code, response.json()["detail"]) == (401, "Usuario inactivo")
    _act_as(person)
    assert (await client.get(f"{API}/me/memberships")).json()["items"] == []
    assert (await client.get(f"{API}/products")).status_code == 401


# --- Cada petición, con el rol de su tienda ------------------------------------------------------


async def test_each_request_uses_the_role_of_its_store(client, db_session):
    other = await _store(db_session)
    await _join(db_session, OWNER_ID, other, "cashier")

    assert (await client.get(f"{API}/users", headers={"X-Store-Id": str(STORE_ID)})).status_code == 200
    # Cajero en B: no ve Personas de B aunque sea dueño en la otra.
    assert (await client.get(f"{API}/users", headers={"X-Store-Id": str(other)})).status_code == 403
    me = (await client.get(f"{API}/auth/me", headers={"X-Store-Id": str(other)})).json()
    assert (me["store_id"], me["role"]) == (str(other), "cashier")


async def test_without_header_the_last_chosen_store_is_used(client, db_session):
    other = await _store(db_session)
    await _join(db_session, OWNER_ID, other, "cashier")
    assert (await client.get(f"{API}/auth/me")).json()["store_id"] == str(STORE_ID)
    await _use(db_session, OWNER_ID, other)
    assert (await client.get(f"{API}/auth/me")).json()["store_id"] == str(other)


async def test_a_store_where_the_person_left_cannot_be_used(client, db_session):
    other = await _store(db_session)
    await _join(db_session, OWNER_ID, other, "cashier", is_active=False)
    assert (await client.get(f"{API}/products", headers={"X-Store-Id": str(other)})).status_code == 401
    assert (await client.get(f"{API}/products")).status_code == 200


# --- Ver y cambiar de tienda ----------------------------------------------------------------------


async def test_my_stores_lists_where_i_work_today(client, db_session):
    other = await _store(db_session, "Tienda B")
    gone = await _store(db_session, "Tienda C")
    blocked = await _store(db_session, "Tienda D")
    await _join(db_session, OWNER_ID, other, "cashier")
    await _join(db_session, OWNER_ID, gone, "cashier", is_active=False)
    await _join(db_session, OWNER_ID, blocked, "owner")
    await _block(db_session, blocked)
    await _use(db_session, OWNER_ID, other)

    items = (await client.get(f"{API}/me/memberships")).json()["items"]
    assert [(i["store_name"], i["role"]) for i in items] == [
        ("Tienda B", "cashier"),
        ("Dev Store", "owner"),
        ("Tienda D", "owner"),
    ]
    assert [i["unavailable_reason"] for i in items][:2] == [None, None]
    assert items[2]["unavailable_reason"] == "Tu cuenta ha sido suspendida. Contacta a soporte."


async def test_switch_store_returns_the_new_session(client, db_session):
    other = await _store(db_session, "Tienda B")
    await _join(db_session, OWNER_ID, other, "cashier")

    response = await client.post(f"{API}/session/context", json={"store_id": str(other)})
    assert response.status_code == 200, response.text
    user = response.json()["user"]
    assert (user["store_id"], user["store_name"], user["role"], user["stores_count"]) == (
        str(other), "Tienda B", "cashier", 2,
    )
    assert user["branch_id"] == str(await _primary(db_session, other))
    assert (await _memberships(db_session, OWNER_ID))[other].last_used_at is not None
    # Las peticiones sin cabecera (clientes de antes) siguen a la elegida.
    assert (await client.get(f"{API}/auth/me")).json()["store_id"] == str(other)


async def test_switch_store_refuses_what_is_not_yours(client, db_session, monkeypatch):
    gone = await _store(db_session)
    blocked = await _store(db_session)
    await _join(db_session, OWNER_ID, gone, "cashier", is_active=False)
    await _join(db_session, OWNER_ID, blocked, "owner")
    await _block(db_session, blocked)

    assert (await client.post(f"{API}/session/context", json={"store_id": str(uuid4())})).status_code == 404
    assert (await client.post(f"{API}/session/context", json={"store_id": str(gone)})).status_code == 403
    refused = await client.post(f"{API}/session/context", json={"store_id": str(blocked)})
    assert refused.status_code == 403
    assert refused.json()["detail"] == "Tu cuenta ha sido suspendida. Contacta a soporte."
    # Nada quedó elegido.
    assert (await client.get(f"{API}/auth/me")).json()["store_id"] == str(STORE_ID)

    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "legacy")
    assert (await client.post(f"{API}/session/context", json={"store_id": str(STORE_ID)})).status_code == 409


async def test_switching_away_from_a_blocked_store_works(client, supabase, db_session):  # noqa: F811
    # Sin DEBUG (fixture supabase): se revisa el acceso de la tienda en cada petición.
    other = await _store(db_session)
    await _join(db_session, OWNER_ID, other, "cashier")
    await _block(db_session, STORE_ID)
    assert (await client.get(f"{API}/products", headers={"X-Store-Id": str(STORE_ID)})).status_code in (401, 403)
    assert (await client.get(f"{API}/me/memberships")).status_code == 200
    response = await client.post(f"{API}/session/context", json={"store_id": str(other)})
    assert response.status_code == 200, response.text
    assert (await client.get(f"{API}/products", headers={"X-Store-Id": str(other)})).status_code == 200


# --- Invitar a quien ya tiene cuenta -------------------------------------------------------------


async def _invite(client, email: str, role: str = "cashier"):
    return await client.post(f"{API}/user-invitations", json={"email": email, "role": role})


def _token(response) -> str:
    return response.json()["dev_invite_url"].rsplit("/", 1)[1]


async def test_an_existing_account_can_be_invited_and_accepts_with_it(client, db_session, sender):
    other = await _store(db_session, "Tienda B")
    person = await _user(db_session, "owner", store_id=other)
    email = await _email(db_session, person)

    created = await _invite(client, email)
    assert created.status_code == 201, created.text
    assert sender.invitations[-1]["existing_account"] is True
    token = _token(created)
    preview = (await client.get(f"{API}/user-invitations/preview/{token}")).json()
    assert preview["existing_account"] is True

    _act_as(person)
    accepted = await client.post(f"{API}/user-invitations/accept-existing", json={"token": token})
    assert accepted.status_code == 200, accepted.text
    user = accepted.json()["user"]
    assert (user["store_id"], user["role"], user["stores_count"]) == (str(STORE_ID), "cashier", 2)

    memberships = await _memberships(db_session, person)
    joined = memberships[STORE_ID]
    assert (joined.role, joined.is_active, joined.last_used_at is not None) == ("cashier", True, True)
    assert await _branches_of(db_session, joined.id) == {await _primary(db_session)}
    # Su tienda de siempre no cambió (ni la cuenta).
    assert (memberships[other].role, memberships[other].is_active) == ("owner", True)
    account = await db_session.get(UserModel, person)
    assert (account.store_id, account.role, account.is_active) == (other, "owner", True)
    invitation = (await db_session.execute(select(UserInvitationModel))).scalars().one()
    assert (invitation.status, invitation.accepted_by_user_id) == ("accepted", person)
    assert (await reconcile_memberships(db_session))["problems"] == 0

    # Ya está: otra vez no.
    again = await client.post(f"{API}/user-invitations/accept-existing", json={"token": token})
    assert again.status_code == 409


async def test_new_account_invitations_still_mail_as_before(client, db_session, sender):
    created = await _invite(client, "nueva@local.test")
    assert created.status_code == 201
    assert "existing_account" not in sender.invitations[-1]
    preview = (await client.get(f"{API}/user-invitations/preview/{_token(created)}")).json()
    assert preview["existing_account"] is False


async def test_invitation_refuses_people_already_in_the_store(client, db_session, sender):
    active = await _user(db_session)
    left = await _user(db_session, is_active=False)
    response = await _invite(client, await _email(db_session, active))
    assert (response.status_code, response.json()["detail"]) == (409, "Esta persona ya es parte de tu tienda")
    response = await _invite(client, await _email(db_session, left))
    assert response.status_code == 409
    assert "Vuelve a darle acceso" in response.json()["detail"]


async def test_legacy_mode_still_refuses_existing_accounts(client, db_session, sender, monkeypatch):
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "legacy")
    other = await _store(db_session)
    person = await _user(db_session, store_id=other)
    response = await _invite(client, await _email(db_session, person))
    assert (response.status_code, response.json()["detail"]) == (409, "Este email ya pertenece a un usuario existente")


async def test_only_the_invited_account_can_accept(client, db_session, sender):
    other = await _store(db_session)
    invited = await _user(db_session, store_id=other)
    stranger = await _user(db_session, store_id=other)
    token = _token(await _invite(client, await _email(db_session, invited)))

    _act_as(stranger)
    response = await client.post(f"{API}/user-invitations/accept-existing", json={"token": token})
    assert response.status_code == 403
    assert STORE_ID not in await _memberships(db_session, stranger)


async def test_revoked_or_expired_invitations_cannot_be_accepted(client, db_session, sender):
    other = await _store(db_session)
    person = await _user(db_session, store_id=other)
    created = await _invite(client, await _email(db_session, person))
    token = _token(created)
    assert (await client.post(f"{API}/user-invitations/{created.json()['id']}/revoke")).status_code == 200
    _act_as(person)
    response = await client.post(f"{API}/user-invitations/accept-existing", json={"token": token})
    assert (response.status_code, response.json()["detail"]) == (409, "Esta invitación fue revocada")

    _act_as(OWNER_ID)
    token = _token(await _invite(client, await _email(db_session, person)))
    await db_session.execute(
        update(UserInvitationModel)
        .where(UserInvitationModel.status == "pending")
        .values(expires_at=datetime.now(UTC) - timedelta(minutes=1))
    )
    await db_session.commit()
    _act_as(person)
    response = await client.post(f"{API}/user-invitations/accept-existing", json={"token": token})
    assert (response.status_code, response.json()["detail"]) == (409, "Esta invitación ha expirado")
    assert STORE_ID not in await _memberships(db_session, person)


async def test_creating_a_second_account_with_the_same_email_is_still_refused(client, db_session, sender):
    other = await _store(db_session)
    person = await _user(db_session, store_id=other)
    token = _token(await _invite(client, await _email(db_session, person)))
    response = await client.post(
        f"{API}/user-invitations/accept", json={"token": token, "full_name": "Otra", "password": "Correcta1!"}
    )
    assert response.status_code == 409


async def _with_password(session, user_id: UUID, password: str = "Correcta1!") -> None:
    from src.infrastructure.auth.password import hash_password

    await session.execute(update(UserModel).where(UserModel.id == user_id).values(password_hash=hash_password(password)))
    await session.commit()


async def test_accept_with_the_password_of_the_existing_account(client, db_session, sender):
    other = await _store(db_session, "Tienda B")
    person = await _user(db_session, "owner", store_id=other)
    await _with_password(db_session, person)
    token = _token(await _invite(client, await _email(db_session, person)))

    wrong = await client.post(f"{API}/user-invitations/accept-with-password", json={"token": token, "password": "Mala1!"})
    assert wrong.status_code == 401
    assert STORE_ID not in await _memberships(db_session, person)

    response = await client.post(
        f"{API}/user-invitations/accept-with-password", json={"token": token, "password": "Correcta1!"}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["access_token"] and body["refresh_token"]
    assert (body["user"]["store_id"], body["user"]["role"]) == (str(STORE_ID), "cashier")
    assert (await _memberships(db_session, person))[STORE_ID].is_active is True


async def test_accept_with_password_signs_in_only_as_the_invited_email(client, db_session, sender, monkeypatch):
    from src.presentation.api.v1 import user_invitations
    from tests.integration.test_auth_supabase_flows import FakeSupabase

    other = await _store(db_session)
    person = await _user(db_session, "owner", store_id=other)
    email = await _email(db_session, person)
    token = _token(await _invite(client, email))

    fake = FakeSupabase()
    fake.sign_in_result = _auth_session(person, email, other)
    monkeypatch.setattr(user_invitations, "get_supabase_client", lambda: fake)
    monkeypatch.setattr(settings, "DEBUG", False)
    response = await client.post(
        f"{API}/user-invitations/accept-with-password", json={"token": token, "password": "Correcta1!"}
    )
    assert response.status_code == 200, response.text
    assert response.json()["refresh_token"] == "refresh-nuevo"
    assert fake.called("sign_in_with_password")[0][1] == {"email": email, "password": "Correcta1!"}


async def test_someone_who_left_their_only_store_can_join_another(client, db_session, sender):
    """`users.is_active` en falso solo copia la baja en su tienda de siempre: no es una cuenta
    suspendida. Puede sumarse a otra tienda y entrar a ella (no a la que dejó)."""
    other = await _store(db_session, "Tienda B")
    person = await _user(db_session, store_id=other, is_active=False)
    await _user(db_session, "owner", store_id=other)  # la tienda B tiene su dueño
    await _with_password(db_session, person)
    token = _token(await _invite(client, await _email(db_session, person)))

    response = await client.post(
        f"{API}/user-invitations/accept-with-password", json={"token": token, "password": "Correcta1!"}
    )
    assert response.status_code == 200, response.text
    assert response.json()["user"]["store_id"] == str(STORE_ID)
    _act_as(person)
    assert (await client.get(f"{API}/products")).status_code == 200
    assert (await client.get(f"{API}/products", headers={"X-Store-Id": str(other)})).status_code == 401
    assert (await reconcile_memberships(db_session))["problems"] == 0


def test_the_email_for_an_existing_account_says_to_sign_in():
    common = dict(
        store_name="Tienda B", invited_by="Rosa", role="cashier", invite_url="https://x/invite/t",
        expires_in_days=7, logo_url="", site_url="https://x",
    )
    assert "entra con tu cuenta de siempre" in invitation_email(existing_account=True, **common).text
    assert "no se creará ninguna cuenta" in invitation_email(**common).text


# --- Personas: rol y estado de cada tienda -------------------------------------------------------


async def test_people_of_a_store_include_who_joined_from_another(client, db_session):
    other = await _store(db_session)
    person = await _user(db_session, "owner", store_id=other)
    await _join(db_session, person, STORE_ID, "cashier")

    people = (await client.get(f"{API}/users")).json()
    row = next(item for item in people["items"] if item["id"] == str(person))
    assert (row["role"], row["is_active"], row["store_id"]) == ("cashier", True, str(STORE_ID))

    # Cambiarle el rol aquí no toca su tienda ni su cuenta.
    assert (await client.patch(f"{API}/users/{person}/role", json={"role": "owner"})).status_code == 200
    assert (await client.patch(f"{API}/users/{person}/status", json={"is_active": False})).status_code == 200
    memberships = await _memberships(db_session, person)
    assert (memberships[STORE_ID].role, memberships[STORE_ID].is_active) == ("owner", False)
    assert (memberships[other].role, memberships[other].is_active) == ("owner", True)
    account = await db_session.get(UserModel, person)
    assert (account.role, account.is_active) == ("owner", True)


async def test_role_change_at_home_does_not_bring_back_someone_who_left(client, db_session):
    """Con varias tiendas, lo viejo (`users`) no se escribe: si se escribiera, el trigger de
    la 058 volvería a dar de alta en la tienda de siempre a alguien dado de baja ahí."""
    person = await _user(db_session)
    other = await _store(db_session)
    await _join(db_session, person, other, "owner")
    assert (await client.patch(f"{API}/users/{person}/status", json={"is_active": False})).status_code == 200
    assert (await client.patch(f"{API}/users/{person}/role", json={"role": "owner"})).status_code == 200
    home = (await _memberships(db_session, person))[STORE_ID]
    assert (home.role, home.is_active) == ("owner", False)
    assert (await reconcile_memberships(db_session))["problems"] == 0


async def test_one_store_people_still_write_the_old_columns(client, db_session):
    """Para poder volver a "legacy": quien está en un solo negocio queda igual en users."""
    person = await _user(db_session)
    assert (await client.patch(f"{API}/users/{person}/role", json={"role": "owner"})).status_code == 200
    assert (await client.patch(f"{API}/users/{person}/status", json={"is_active": False})).status_code == 200
    db_session.expire_all()
    account = await db_session.get(UserModel, person)
    assert (account.role, account.is_active) == ("owner", False)
    assert (await reconcile_memberships(db_session))["problems"] == 0


async def test_owner_to_cashier_in_another_store_gets_the_principal(client, db_session):
    other = await _store(db_session)
    person = await _user(db_session, "owner", store_id=other)
    await _join(db_session, person, STORE_ID, "owner")
    assert (await client.patch(f"{API}/users/{person}/role", json={"role": "cashier"})).status_code == 200
    joined = (await _memberships(db_session, person))[STORE_ID]
    assert await _branches_of(db_session, joined.id) == {await _primary(db_session)}


async def test_last_owner_rule_counts_owners_of_this_store(client, db_session):
    # El dueño de la tienda también es cajero en otra: sigue siendo el último dueño aquí.
    other = await _store(db_session)
    await _join(db_session, OWNER_ID, other, "cashier")
    response = await client.patch(f"{API}/users/{OWNER_ID}/role", json={"role": "cashier"})
    assert response.status_code == 409


async def test_platform_and_billing_see_people_by_store(db_session):
    other = await _store(db_session, "Tienda B")
    person = await _user(db_session, "cashier")
    await _join(db_session, person, other, "owner")

    people, _ = await PlatformQueries(db_session).store_people(other)
    assert [(p.email, p.role) for p in people] == [(await _email(db_session, person), "owner")]
    owners = [u.email for u in await UserRepository(db_session).list_active_by_store(other) if u.role == "owner"]
    assert owners == [await _email(db_session, person)]
    health = await PlatformQueries(db_session).store_health(other)
    assert health.users == 1
