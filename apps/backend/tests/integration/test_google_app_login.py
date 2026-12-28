"""Entrar con Google desde la app (después de B2).

La app abre Google en el navegador del teléfono y Supabase la devuelve a
`tutiendamiga://auth/callback`. El backend acepta solo esa vuelta (y Expo Go fuera de
producción): si no, cualquiera podría pedir que el código de Google llegue a otra dirección.
En v1 la app solo deja entrar: una cuenta de Google sin tienda no crea una desde la app.
"""

from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import pytest
from sqlalchemy import func, select
from supabase import create_client

from src.config.settings import settings
from src.infrastructure.auth.supabase_client import _stateless_options
from src.infrastructure.database.models import StoreModel, UserModel
from src.infrastructure.database.models.pkce_verifier_model import PkceVerifierModel
from src.presentation import dependencies
from src.presentation.api.v1 import auth as auth_api

API = "/api/v1"
FAKE_ANON_KEY = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.c2lnbmF0dXJl"
EXPO_GO = "exp://10.0.2.2:8081/--/auth/callback"


@pytest.fixture
def google_on(monkeypatch):
    real_client = create_client("https://example.supabase.co", FAKE_ANON_KEY, options=_stateless_options())
    monkeypatch.setattr(auth_api, "get_supabase_client", lambda: real_client)
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "ENVIRONMENT", "test")
    monkeypatch.setattr(settings, "AUTH_GOOGLE_ENABLED", True)


def _redirect_of(response) -> str:
    return parse_qs(urlparse(response.json()["url"]).query)["redirect_to"][0]


async def test_the_app_comes_back_to_its_own_scheme(client, db_session, google_on):
    response = await client.post(f"{API}/auth/oauth/google", json={"app_redirect": "tutiendamiga://auth/callback"})

    assert response.status_code == 200, response.text
    redirect = urlparse(_redirect_of(response))
    assert (redirect.scheme, redirect.netloc, redirect.path) == ("tutiendamiga", "auth", "/callback")
    state = parse_qs(redirect.query)["state"][0]
    # El verificador PKCE queda guardado con ese state, igual que en la web.
    await db_session.flush()
    saved = await db_session.scalar(select(func.count()).select_from(PkceVerifierModel).where(PkceVerifierModel.state == state))
    assert saved == 1


async def test_without_body_the_web_keeps_its_callback(client, google_on):
    response = await client.post(f"{API}/auth/oauth/google")

    assert response.status_code == 200
    assert _redirect_of(response).startswith(f"{settings.FRONTEND_URL}/auth/callback?state=")


async def test_expo_go_is_allowed_outside_production(client, google_on):
    response = await client.post(f"{API}/auth/oauth/google", json={"app_redirect": EXPO_GO})

    assert response.status_code == 200
    assert _redirect_of(response).startswith(EXPO_GO + "?state=")


@pytest.mark.parametrize(
    "redirect",
    [
        "https://evil.example/auth/callback",
        "tutiendamiga://auth/callback/../steal",
        "tutiendamiga://otra",
        "exp://10.0.2.2:8081/--/auth/callback?x=https://evil.example",
        "exp://evil.example/--/otra",
        "javascript:alert(1)",
    ],
)
async def test_unknown_redirects_are_refused(client, google_on, redirect):
    response = await client.post(f"{API}/auth/oauth/google", json={"app_redirect": redirect})

    assert response.status_code == 400
    assert "no permitida" in response.json()["detail"]


async def test_production_only_takes_the_app_scheme(client, google_on, monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    assert auth_api.allowed_app_redirect("tutiendamiga://auth/callback")
    assert not auth_api.allowed_app_redirect(EXPO_GO)


async def test_the_app_does_not_skip_the_google_switch(client, monkeypatch):
    # En local la web tiene un atajo de desarrollo; la app no lo usa: con Google apagado
    # recibe el mensaje claro.
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "ENVIRONMENT", "local")
    monkeypatch.setattr(settings, "AUTH_GOOGLE_ENABLED", False)

    response = await client.post(f"{API}/auth/oauth/google", json={"app_redirect": "tutiendamiga://auth/callback"})

    assert response.status_code == 400
    assert "Google no está activado" in response.json()["detail"]


def _google(monkeypatch, email: str, user_id: str | None = None, metadata: dict | None = None):
    user = SimpleNamespace(id=user_id or str(uuid4()), email=email, user_metadata=metadata or {"full_name": "Ana"})

    class FakeAuth:
        def exchange_code_for_session(self, _params):
            return SimpleNamespace(session=SimpleNamespace(access_token="tok", refresh_token="ref"), user=user)

    monkeypatch.setattr(auth_api, "get_supabase_client", lambda: SimpleNamespace(auth=FakeAuth()))
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "ENVIRONMENT", "test")


async def test_a_google_account_without_store_is_sent_to_the_web(client, db_session, monkeypatch):
    email = f"sin-tienda-{uuid4().hex[:6]}@google.test"
    _google(monkeypatch, email)
    stores_before = await db_session.scalar(select(func.count()).select_from(StoreModel))

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "state": None, "client": "app"})

    assert response.status_code == 403
    assert response.json()["error"] == "no_store"
    assert "Créala en la web" in response.json()["detail"]
    assert await db_session.scalar(select(func.count()).select_from(StoreModel)) == stores_before
    assert await db_session.scalar(select(func.count()).select_from(UserModel).where(UserModel.email == email)) == 0


async def test_an_existing_owner_enters_from_the_app(client, monkeypatch):
    _google(
        monkeypatch,
        "dev@local.dev",
        user_id=str(dependencies.DEV_USER_ID),
        metadata={"store_id": str(dependencies.DEV_STORE_ID), "role": "owner"},
    )

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "client": "app"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["refresh_token"] == "ref"
    assert body["user"]["store_id"] == str(dependencies.DEV_STORE_ID)


async def test_the_web_still_creates_the_store(client, db_session, monkeypatch):
    email = f"nueva-{uuid4().hex[:6]}@google.test"
    _google(monkeypatch, email)

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c"})

    assert response.status_code == 200, response.text
    assert response.json()["user"]["role"] == "owner"


async def test_an_unknown_client_is_rejected(client, monkeypatch):
    _google(monkeypatch, "x@google.test")
    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "c", "client": "otro"})
    assert response.status_code == 422


async def test_a_rejected_code_gets_a_message_in_spanish(client, monkeypatch):
    from supabase_auth.errors import AuthApiError

    class FakeAuth:
        def exchange_code_for_session(self, _params):
            raise AuthApiError("invalid flow state, no valid flow state found", 404, "flow_state_not_found")

    monkeypatch.setattr(auth_api, "get_supabase_client", lambda: SimpleNamespace(auth=FakeAuth()))
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "ENVIRONMENT", "test")

    response = await client.post(f"{API}/auth/oauth/callback", json={"code": "viejo", "client": "app"})

    assert response.status_code == 401
    assert response.json()["detail"] == "Google no confirmó el ingreso o el intento venció. Vuelve a intentarlo."
