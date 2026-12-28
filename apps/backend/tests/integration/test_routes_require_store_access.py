"""Toda ruta autenticada pasa por el contexto (usuario activo + acceso de la tienda).

Antes 8 rutas (entre ellas crear venta) solo validaban el token: una tienda
suspendida o un cajero desactivado seguia vendiendo mientras su token durara.
El ultimo test recorre todas las rutas para que ninguna nueva quede afuera.
"""

from uuid import uuid4

import pytest
from fastapi.routing import APIRoute

from tests.people import set_active
from src.config.settings import settings
from src.infrastructure.database.models import StoreModel
from src.main import app
from src.presentation import dependencies

TOKEN_ONLY_BEFORE = [
    ("GET", "/api/v1/sales"),
    ("POST", "/api/v1/sales"),
    ("GET", f"/api/v1/sales/{uuid4()}"),
    ("POST", f"/api/v1/sales/{uuid4()}/void"),
    ("GET", "/api/v1/store"),
    ("GET", "/api/v1/exchange-rates"),
    ("GET", "/api/v1/dashboard/summary"),
    ("GET", "/api/v1/reports/sales?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z"),
]


async def _call(client, method: str, path: str):
    body = {"items": [], "payment_method": "efectivo"} if method == "POST" else None
    return await client.request(method, path, json=body)


@pytest.mark.parametrize(("method", "path"), TOKEN_ONLY_BEFORE)
async def test_former_token_only_routes_reject_a_suspended_store(client, db_session, monkeypatch, method, path):
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    store.access_status = "suspended"
    store.is_active = False
    await db_session.commit()
    monkeypatch.setattr(settings, "DEBUG", False)

    response = await _call(client, method, path)

    assert response.status_code == 401, response.text
    assert "suspendida" in response.json()["detail"]


@pytest.mark.parametrize(("method", "path"), TOKEN_ONLY_BEFORE)
async def test_former_token_only_routes_reject_an_inactive_user(client, db_session, monkeypatch, method, path):
    await set_active(db_session, dependencies.DEV_USER_ID, False)
    monkeypatch.setattr(settings, "DEBUG", False)

    response = await _call(client, method, path)

    assert response.status_code == 401, response.text


def _dependency_names(dependant) -> set[str]:
    names: set[str] = set()
    for sub in dependant.dependencies:
        names.add(getattr(sub.call, "__name__", ""))
        names |= _dependency_names(sub)
    return names


# Rutas que a proposito no llevan usuario: salud, login/registro, invitaciones
# por token, catalogo publico y leads.
PUBLIC_PREFIXES = (
    "/health/",
    "/api/v1/auth/login",
    "/api/v1/auth/register",
    "/api/v1/auth/refresh",
    "/api/v1/auth/logout",
    "/api/v1/auth/dev-login",
    "/api/v1/auth/oauth/",
    "/api/v1/auth/forgot-password",
    "/api/v1/auth/reset-password",
    "/api/v1/auth/admin/expire-trials",
    "/api/v1/user-invitations/preview/",
    "/api/v1/user-invitations/accept",
    "/api/v1/public/",
)

# Fase 2: ver tus tiendas, cambiar de tienda y aceptar una invitación con tu cuenta. A
# propósito sin el contexto de UNA tienda (para poder irse de una bloqueada o donde ya no
# trabaja), pero siempre con sesión (test de abajo).
SESSION_ROUTES = {
    ("GET", "/api/v1/me/memberships"),
    ("POST", "/api/v1/session/context"),
    ("POST", "/api/v1/user-invitations/accept-existing"),
    # Fase B2: pedir y cancelar el borrado de la cuenta, aunque la tienda esté bloqueada o
    # en solo lectura (es de la persona, no de una tienda).
    ("GET", "/api/v1/me/account-deletion"),
    ("POST", "/api/v1/me/account-deletion"),
    ("DELETE", "/api/v1/me/account-deletion"),
}


def test_every_authenticated_route_goes_through_the_user_context():
    offenders = []
    for route in app.routes:
        if not isinstance(route, APIRoute) or route.path.startswith(PUBLIC_PREFIXES):
            continue
        deps = _dependency_names(route.dependant)
        # Plataforma usa su propia puerta (test_platform_access.py).
        if "get_platform_actor" in deps:
            continue
        if any((method, route.path) in SESSION_ROUTES for method in route.methods):
            continue
        if "get_current_user_context" not in deps:
            offenders.append(f"{sorted(route.methods)} {route.path}")
    assert offenders == [], "Rutas sin contexto de usuario: " + ", ".join(offenders)


def test_session_routes_still_need_a_signed_in_person():
    found = set()
    for route in app.routes:
        if not isinstance(route, APIRoute):
            continue
        for method in route.methods:
            if (method, route.path) in SESSION_ROUTES:
                found.add((method, route.path))
                assert "get_current_user" in _dependency_names(route.dependant), route.path
    assert found == SESSION_ROUTES
