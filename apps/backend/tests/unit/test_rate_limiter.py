"""Limitadores en memoria, IP del cliente y middleware general (sin base de datos)."""

import base64
import json
import time

import pytest
from httpx import ASGITransport, AsyncClient
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from src.infrastructure.auth.jwt_utils import is_expired
from src.infrastructure.services.rate_limit import in_memory_rate_limiter as limits
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    InMemoryRateLimiter,
    SlidingWindowCounter,
)
from src.presentation import client_ip as client_ip_module
from src.presentation.client_ip import client_ip, is_internal_call, rate_limit_key
from src.presentation.middleware import rate_limit as middleware
from src.presentation.rate_limiting import wait_text


class Clock:
    def __init__(self, now: float = 1000.0):
        self.now = now

    def __call__(self) -> float:
        return self.now


# --- Ventana exacta ---


def test_exact_limiter_allows_up_to_the_max_and_says_how_long_to_wait():
    clock = Clock()
    limiter = InMemoryRateLimiter(max_requests=3, window_seconds=60, clock=clock)
    assert [limiter.hit("a").allowed for _ in range(3)] == [True, True, True]

    clock.now += 20
    denied = limiter.hit("a")

    assert denied.allowed is False
    assert denied.retry_after == 40
    assert limiter.hit("b").allowed  # otra llave, otro cupo


def test_exact_limiter_frees_the_quota_as_time_passes_and_rejected_do_not_count():
    clock = Clock()
    limiter = InMemoryRateLimiter(max_requests=2, window_seconds=10, clock=clock)
    limiter.hit("a")
    clock.now += 5
    limiter.hit("a")
    for _ in range(50):
        assert not limiter.hit("a").allowed

    clock.now += 5  # la primera salió de la ventana
    assert limiter.hit("a").allowed
    assert not limiter.hit("a").allowed


def test_peek_does_not_count():
    limiter = InMemoryRateLimiter(max_requests=1, window_seconds=60, clock=Clock())
    assert limiter.peek("a").allowed
    assert limiter.peek("a").allowed
    limiter.hit("a")
    assert not limiter.peek("a").allowed


def test_exact_limiter_forgets_idle_keys_and_caps_the_number_of_keys(monkeypatch):
    monkeypatch.setattr(limits, "_SWEEP_EVERY", 10)
    clock = Clock()
    limiter = InMemoryRateLimiter(max_requests=5, window_seconds=60, max_keys=50, clock=clock)
    for i in range(40):
        limiter.hit(f"old-{i}")
    clock.now += 61
    for i in range(20):
        limiter.hit(f"new-{i}")
    assert len(limiter) <= 21  # las viejas se borraron

    for i in range(500):  # alguien inventando llaves
        limiter.hit(f"spam-{i}")
    assert len(limiter) <= 50


# --- Ventana aproximada (2 contadores) ---


def test_counter_allows_the_max_in_a_window_then_blocks_until_the_next():
    clock = Clock(600.0)  # justo al empezar una ventana de 60 s
    limiter = SlidingWindowCounter(max_requests=100, window_seconds=60, clock=clock)
    assert all(limiter.hit("a").allowed for _ in range(100))

    denied = limiter.hit("a")

    assert not denied.allowed
    assert 1 <= denied.retry_after <= 60


def test_counter_weighs_the_previous_window_so_there_is_no_burst_at_the_edge():
    clock = Clock(600.0)
    limiter = SlidingWindowCounter(max_requests=100, window_seconds=60, clock=clock)
    for _ in range(100):
        limiter.hit("a")

    clock.now = 660.0 + 6  # 10 % de la ventana nueva: la anterior pesa 90
    allowed = sum(limiter.hit("a").allowed for _ in range(100))

    assert allowed == 10
    denied = limiter.hit("a")
    assert not denied.allowed and denied.retry_after >= 1


def test_counter_is_free_again_after_two_quiet_windows():
    clock = Clock(600.0)
    limiter = SlidingWindowCounter(max_requests=5, window_seconds=60, clock=clock)
    for _ in range(5):
        limiter.hit("a")
    clock.now += 125
    assert all(limiter.hit("a").allowed for _ in range(5))


def test_counter_memory_is_bounded(monkeypatch):
    monkeypatch.setattr(limits, "_SWEEP_EVERY", 10)
    clock = Clock(600.0)
    limiter = SlidingWindowCounter(max_requests=600, window_seconds=60, max_keys=100, clock=clock)
    for i in range(1000):
        limiter.hit(f"k{i}")
    assert len(limiter) <= 100
    clock.now += 200
    limiter.hit("fresh")
    for i in range(20):
        limiter.hit(f"again{i}")
    assert len(limiter) <= 22


def test_invalid_configuration_is_rejected():
    with pytest.raises(ValueError):
        InMemoryRateLimiter(max_requests=0, window_seconds=60)
    with pytest.raises(ValueError):
        SlidingWindowCounter(max_requests=10, window_seconds=0)


# --- IP del cliente ---


def _request(headers: dict[str, str] | None = None, client=("172.18.0.9", 5000)) -> Request:
    raw = [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()]
    return Request({"type": "http", "headers": raw, "client": client, "method": "GET", "path": "/"})


def test_client_ip_is_the_one_the_proxy_appended_not_the_one_the_client_wrote():
    assert client_ip(_request({"x-forwarded-for": "1.2.3.4, 200.87.1.2"})) == "200.87.1.2"
    assert client_ip(_request({"x-forwarded-for": " 200.87.1.2 "})) == "200.87.1.2"


def test_client_ip_with_two_trusted_proxies(monkeypatch):
    monkeypatch.setattr(client_ip_module.settings, "TRUSTED_PROXY_HOPS", 2)
    assert client_ip(_request({"x-forwarded-for": "9.9.9.9, 200.87.1.2, 172.70.0.1"})) == "200.87.1.2"
    assert client_ip(_request({"x-forwarded-for": "200.87.1.2"})) == "200.87.1.2"


def test_client_ip_from_a_trusted_header(monkeypatch):
    monkeypatch.setattr(client_ip_module.settings, "CLIENT_IP_HEADER", "cf-connecting-ip")
    request = _request({"cf-connecting-ip": "200.87.1.3", "x-forwarded-for": "200.87.1.2"})
    assert client_ip(request) == "200.87.1.3"
    assert client_ip(_request({"cf-connecting-ip": "basura", "x-forwarded-for": "200.87.1.2"})) == "200.87.1.2"


def test_client_ip_ignores_garbage_and_falls_back_to_the_socket():
    assert client_ip(_request({"x-forwarded-for": "evil\r\nx: 1"})) == "172.18.0.9"
    assert client_ip(_request({"x-forwarded-for": ","})) == "172.18.0.9"
    assert client_ip(_request(client=None)) == "unknown"


def test_ipv6_is_counted_per_network_and_ipv4_mapped_as_ipv4():
    assert rate_limit_key("2a02:4780:95:60ae::1") == rate_limit_key("2a02:4780:95:60ae:ffff::2")
    assert rate_limit_key("2a02:4780:95:60ae::1") != rate_limit_key("2a02:4780:95:60af::1")
    assert rate_limit_key("::ffff:200.87.1.2") == "200.87.1.2"
    assert rate_limit_key("200.87.1.2") == "200.87.1.2"
    assert rate_limit_key("unknown") == "unknown"


def test_internal_call_is_a_private_address_without_forwarded_header():
    assert is_internal_call(_request())
    assert not is_internal_call(_request({"x-forwarded-for": "200.87.1.2"}))
    assert not is_internal_call(_request(client=("200.87.1.2", 1)))


def test_is_expired_reads_exp_without_trusting_anything_else():
    now = 1_000_000.0
    assert is_expired(_jwt(now - 1), now=now)
    assert is_expired(_jwt(now), now=now)
    assert not is_expired(_jwt(now + 60), now=now)
    assert not is_expired("no-es-un-jwt", now=now)
    assert not is_expired("a.b.c", now=now)
    no_exp = base64.urlsafe_b64encode(json.dumps({"sub": "x"}).encode()).decode().rstrip("=")
    assert not is_expired(f"h.{no_exp}.s", now=now)
    weird = base64.urlsafe_b64encode(json.dumps({"exp": True}).encode()).decode().rstrip("=")
    assert not is_expired(f"h.{weird}.s", now=now)


def test_wait_text():
    assert wait_text(5) == "unos segundos"
    assert wait_text(60) == "1 minuto"
    assert wait_text(61) == "2 minutos"
    assert wait_text(900) == "15 minutos"
    assert wait_text(3600) == "1 hora"
    assert wait_text(7200) == "2 horas"


# --- Middleware ---


def _jwt(exp: float) -> str:
    def b64(data: dict) -> str:
        return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")

    return f"{b64({'alg': 'HS256'})}.{b64({'exp': exp})}.firma"


async def _endpoint(request: Request):
    token = request.headers.get("authorization", "").removeprefix("Bearer ")
    if token == "inventado" or is_expired(token):
        return JSONResponse({"detail": "Token inválido"}, status_code=401)
    return JSONResponse({"ok": True})


@pytest.fixture
def app(monkeypatch):
    frozen = Clock(1030.0)  # reloj fijo: la prueba no depende del borde de la ventana
    monkeypatch.setattr(middleware, "user_rate_limiter", SlidingWindowCounter(max_requests=5, window_seconds=60, clock=frozen))
    monkeypatch.setattr(middleware, "global_rate_limiter", SlidingWindowCounter(max_requests=5, window_seconds=60, clock=frozen))
    monkeypatch.setattr(middleware, "ip_rate_limiter", SlidingWindowCounter(max_requests=8, window_seconds=60, clock=frozen))
    monkeypatch.setattr(middleware, "bad_token_rate_limiter", InMemoryRateLimiter(max_requests=3, window_seconds=60))
    starlette = Starlette(routes=[Route("/x", _endpoint, methods=["GET", "POST", "OPTIONS"])])
    starlette.add_middleware(middleware.RateLimitMiddleware)
    return starlette


def _client(app) -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app, client=("172.18.0.2", 1)), base_url="http://t")


async def test_invented_tokens_are_cut_after_a_few_rejections(app):
    async with _client(app) as client:
        for _ in range(3):
            assert (await client.get("/x", headers={"authorization": "Bearer inventado", "x-forwarded-for": "200.1.1.1"})).status_code == 401

        blocked = await client.get("/x", headers={"authorization": "Bearer otro-inventado", "x-forwarded-for": "200.1.1.1"})
        other_ip = await client.get("/x", headers={"authorization": "Bearer bueno", "x-forwarded-for": "200.1.1.2"})

    assert blocked.status_code == 429
    assert "sesión que no es válida" in blocked.json()["detail"]
    assert other_ip.status_code == 200


async def test_expired_sessions_are_not_counted_as_invented_tokens(app):
    async with _client(app) as client:
        # 5 > cupo de tokens rechazados (3) y < techo por IP (8).
        for i in range(5):
            expired = _jwt(time.time() - 60 - i)
            assert (await client.get("/x", headers={"authorization": f"Bearer {expired}", "x-forwarded-for": "200.1.1.7"})).status_code == 401
        fresh = await client.get("/x", headers={"authorization": f"Bearer {_jwt(time.time() + 3600)}", "x-forwarded-for": "200.1.1.7"})
    assert fresh.status_code == 200


async def test_ip_ceiling_applies_to_everyone_behind_one_ip(app):
    async with _client(app) as client:
        statuses = [
            (await client.get("/x", headers={"authorization": f"Bearer persona-{i}", "x-forwarded-for": "200.1.1.3"})).status_code
            for i in range(9)
        ]
    assert statuses == [200] * 8 + [429]


async def test_preflight_requests_are_not_counted(app):
    async with _client(app) as client:
        for _ in range(10):
            response = await client.options("/x", headers={"x-forwarded-for": "200.1.1.4"})
            assert response.status_code != 429
        assert (await client.get("/x", headers={"x-forwarded-for": "200.1.1.4"})).status_code == 200


async def test_the_429_explains_and_says_when_to_retry(app):
    async with _client(app) as client:
        for _ in range(5):
            await client.post("/x", headers={"x-forwarded-for": "200.1.1.5"})
        blocked = await client.post("/x", headers={"x-forwarded-for": "200.1.1.5"})

    assert blocked.status_code == 429
    assert blocked.headers["content-type"] == "application/json"
    retry = int(blocked.headers["retry-after"])
    assert blocked.json() == {
        "error": "rate_limited",
        "detail": f"Hay demasiadas solicitudes desde tu conexión. Intenta de nuevo en {wait_text(retry)}.",
        "retry_after": retry,
    }


def test_every_limiter_is_reset_by_reset_all():
    limiter = limits.login_rate_limiter
    for _ in range(limiter.max_requests):
        limiter.hit("200.1.1.6")
    assert not limiter.hit("200.1.1.6").allowed
    limits.reset_all()
    assert limiter.hit("200.1.1.6").allowed
    limits.reset_all()
