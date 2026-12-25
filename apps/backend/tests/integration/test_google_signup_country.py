"""Crear la tienda con Google respeta el país elegido en "Crear tienda" (plan Internacional).

La web guarda el país en una cookie corta mientras la persona va a Google y lo manda en
`/auth/oauth/callback`. Solo se usa si esa cuenta crea una tienda nueva; sin país, o con uno
desconocido, la tienda queda en Bolivia y el ingreso nunca falla por esto.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models import StoreModel, UserModel
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.presentation import dependencies
from src.presentation.api.v1 import auth as auth_api

API = "/api/v1"


def _google(monkeypatch, email: str, user_id: str | None = None, metadata: dict | None = None):
    user = SimpleNamespace(
        id=user_id or str(uuid4()), email=email, user_metadata=metadata or {"full_name": "Ana Google"}
    )

    class FakeAuth:
        def exchange_code_for_session(self, _params):
            return SimpleNamespace(session=SimpleNamespace(access_token="tok", refresh_token="ref"), user=user)

    monkeypatch.setattr(auth_api, "get_supabase_client", lambda: SimpleNamespace(auth=FakeAuth()))
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "ENVIRONMENT", "test")


async def _store_of(db_session, email: str) -> StoreModel:
    user = (await db_session.execute(select(UserModel).where(UserModel.email == email))).scalar_one()
    account = await UserRepository(db_session).get_by_id(user.id)
    db_session.expire_all()
    return await db_session.get(StoreModel, account.store_id)


async def test_google_sign_up_creates_the_store_in_the_chosen_country(client, db_session, monkeypatch):
    _google(monkeypatch, "ana@google-cl.test")

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "state": None, "country": "CL"})

    assert response.status_code == 200, response.text
    assert (response.json()["user"]["currency"], response.json()["user"]["currency_decimals"]) == ("CLP", 0)
    store = await _store_of(db_session, "ana@google-cl.test")
    assert (store.country, store.currency, store.locale, store.timezone) == ("CL", "CLP", "es-CL", "America/Santiago")


@pytest.mark.parametrize("country", [None, "", "XX", "zz-top"])
async def test_without_a_known_country_google_stays_in_bolivia(client, db_session, monkeypatch, country):
    email = f"ana-{uuid4().hex[:6]}@google-bo.test"
    _google(monkeypatch, email)

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "country": country})

    assert response.status_code == 200, response.text
    store = await _store_of(db_session, email)
    assert (store.country, store.currency, store.timezone) == ("BO", "BOB", "America/La_Paz")


async def test_an_existing_account_keeps_its_store_as_it_is(client, db_session, monkeypatch):
    # La cuenta de siempre (tienda en Bolivia) entra con Google desde un "Crear tienda" en Chile:
    # su tienda no cambia.
    _google(
        monkeypatch,
        "dev@local.dev",
        user_id=str(dependencies.DEV_USER_ID),
        metadata={"store_id": str(dependencies.DEV_STORE_ID), "role": "owner"},
    )

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "country": "CL"})

    assert response.status_code == 200, response.text
    db_session.expire_all()
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    assert (store.country, store.currency) == ("BO", "BOB")
