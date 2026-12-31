"""Límites de peticiones contra la app real (docs/despliegue/limites-de-peticiones.md)."""

import pytest

from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    InMemoryRateLimiter,
    SlidingWindowCounter,
    login_account_rate_limiter,
    login_rate_limiter,
)
from src.presentation.api.v1 import auth as auth_api
from src.presentation.middleware import rate_limit as middleware

OWNER = {"Authorization": "Bearer dev-token-123"}
CASHIER = {"Authorization": "Bearer dev-cashier-token-123"}


def _from(ip: str, **extra) -> dict:
    # Como llega por Traefik: lo último de X-Forwarded-For es la IP real.
    return {"x-forwarded-for": ip, **extra}


@pytest.fixture
def small_limits(monkeypatch):
    """Cupos chicos para no hacer cientos de peticiones en cada prueba.

    Con un reloj fijo: la ventana aproximada se alinea con el reloj y, si la prueba
    cruzara justo el borde entre dos ventanas, dejaría pasar alguna de más.
    """
    frozen = lambda: 1030.0  # noqa: E731 - mitad de una ventana de 60 s
    limits = {
        "user": SlidingWindowCounter(max_requests=3, window_seconds=60, clock=frozen),
        "anon": SlidingWindowCounter(max_requests=3, window_seconds=60, clock=frozen),
        "ip": SlidingWindowCounter(max_requests=1000, window_seconds=60, clock=frozen),
    }
    monkeypatch.setattr(middleware, "user_rate_limiter", limits["user"])
    monkeypatch.setattr(middleware, "global_rate_limiter", limits["anon"])
    monkeypatch.setattr(middleware, "ip_rate_limiter", limits["ip"])
    return limits


async def test_login_is_limited_per_connection(client):
    for i in range(login_rate_limiter.max_requests):
        response = await client.post(
            "/api/v1/auth/login", json={"email": f"p{i}@example.com", "password": "wrong-password"}, headers=_from("200.1.1.1")
        )
        assert response.status_code == 401

    blocked = await client.post(
        "/api/v1/auth/login", json={"email": "otra@example.com", "password": "wrong-password"}, headers=_from("200.1.1.1")
    )

    assert blocked.status_code == 429
    assert "desde tu conexión" in blocked.json()["detail"]
    assert int(blocked.headers["retry-after"]) > 0
    # Otra conexión no comparte ese cupo.
    other = await client.post(
        "/api/v1/auth/login", json={"email": "otra@example.com", "password": "wrong-password"}, headers=_from("200.1.1.2")
    )
    assert other.status_code == 401


async def test_login_is_limited_per_account_from_any_connection(client):
    payload = {"email": "victima@example.com", "password": "adivinando"}
    for i in range(login_account_rate_limiter.max_requests):
        response = await client.post("/api/v1/auth/login", json=payload, headers=_from(f"200.2.0.{i}"))
        assert response.status_code == 401

    blocked = await client.post(
        "/api/v1/auth/login", json={**payload, "email": "Victima@Example.com"}, headers=_from("200.2.1.1")
    )

    assert blocked.status_code == 429
    detail = blocked.json()["detail"]
    assert "para esta cuenta" in detail and "minutos" in detail


async def test_register_is_limited_per_connection(client, monkeypatch):
    monkeypatch.setattr(auth_api, "register_rate_limiter", InMemoryRateLimiter(max_requests=1, window_seconds=3600))
    body = {"email": "a@x.com", "password": "Secreta123!", "full_name": "Ana", "store_name": "Tienda A"}
    assert (await client.post("/api/v1/auth/register", json=body, headers=_from("200.3.0.1"))).status_code == 201

    blocked = await client.post(
        "/api/v1/auth/register", json={**body, "email": "b@x.com", "store_name": "B"}, headers=_from("200.3.0.1")
    )

    assert blocked.status_code == 429
    assert "varias tiendas" in blocked.json()["detail"]


async def test_each_person_has_their_own_quota_on_the_same_wifi(client, small_limits):
    same_wifi = "200.4.0.1"
    for _ in range(3):
        assert (await client.get("/api/v1/products", headers=_from(same_wifi, **OWNER))).status_code == 200

    blocked = await client.get("/api/v1/products", headers=_from(same_wifi, **OWNER))
    coworker = await client.get("/api/v1/products", headers=_from(same_wifi, **CASHIER))

    assert blocked.status_code == 429
    body = blocked.json()
    assert body["error"] == "rate_limited"
    assert body["retry_after"] == int(blocked.headers["retry-after"]) > 0
    assert "demasiadas solicitudes seguidas" in body["detail"]
    assert coworker.status_code == 200


async def test_a_person_keeps_the_same_quota_from_another_connection(client, small_limits):
    for i in range(3):
        await client.get("/api/v1/products", headers=_from(f"200.5.0.{i}", **OWNER))

    assert (await client.get("/api/v1/products", headers=_from("200.5.9.9", **OWNER))).status_code == 429


async def test_requests_without_session_are_limited_per_ip(client, small_limits):
    for _ in range(3):
        assert (await client.get("/api/v1/products", headers=_from("200.6.0.1"))).status_code == 200

    blocked = await client.get("/api/v1/products", headers=_from("200.6.0.1"))

    assert blocked.status_code == 429
    assert "desde tu conexión" in blocked.json()["detail"]
    assert (await client.get("/api/v1/products", headers=_from("200.6.0.2"))).status_code == 200


async def test_inventing_the_first_forwarded_ip_does_not_give_a_new_quota(client, small_limits):
    for i in range(3):
        await client.get("/api/v1/products", headers=_from(f"10.9.9.{i}, 200.7.0.1"))

    spoofed = await client.get("/api/v1/products", headers=_from("1.2.3.4, 200.7.0.1"))

    assert spoofed.status_code == 429


async def test_internal_calls_from_the_web_server_skip_the_ip_limits(client, small_limits):
    # Sin X-Forwarded-For desde la red interna (el cliente de prueba es 127.0.0.1).
    for _ in range(10):
        assert (await client.get("/api/v1/products")).status_code == 200


async def test_with_session_the_internal_calls_still_count_per_person(client, small_limits):
    for _ in range(3):
        await client.get("/api/v1/products", headers=OWNER)

    assert (await client.get("/api/v1/products", headers=OWNER)).status_code == 429


async def test_health_check_is_never_rate_limited(client, small_limits):
    for _ in range(10):
        response = await client.get("/health/live", headers=_from("200.8.0.1"))
        assert response.status_code == 200


async def test_normal_use_is_far_below_the_limits(client):
    """Con los valores reales, 60 peticiones seguidas de una persona pasan todas."""
    for _ in range(60):
        assert (await client.get("/api/v1/products", headers=_from("200.9.0.1", **OWNER))).status_code == 200


async def test_can_be_turned_off(client, small_limits, monkeypatch):
    monkeypatch.setattr(middleware.settings, "RATE_LIMIT_ENABLED", False)
    for _ in range(10):
        assert (await client.get("/api/v1/products", headers=_from("200.10.0.1"))).status_code == 200
