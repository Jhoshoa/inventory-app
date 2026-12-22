"""Modo consulta (docs/suscripcion/PLAN.md §4 y §6).

Una tienda sin pago sigue entrando, consulta y paga; las escrituras responden
402 salvo las marcadas a proposito. Con READ_ONLY_MODE_ENABLED=false todo queda
como antes (sin pago no entra).
"""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi.routing import APIRoute

from src.config.settings import settings
from src.infrastructure.database.models import StoreModel, UserModel
from src.main import app
from src.presentation import dependencies
from src.presentation.subscription_policy import is_allowed, policy_flags

PRODUCT = {"name": "Arroz", "price": "10.00", "stock": 5}


@pytest.fixture
def read_only_mode(monkeypatch):
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)


@pytest.fixture
def real_store_checks(monkeypatch):
    # El cliente de tests corre en DEBUG, que salta el chequeo de la tienda.
    monkeypatch.setattr(settings, "DEBUG", False)


async def _set_store(db_session, **values):
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    for key, value in values.items():
        setattr(store, key, value)
    await db_session.commit()


async def _expire_trial(db_session):
    await _set_store(
        db_session,
        subscription_status="trial",
        trial_expires_at=datetime.now(UTC) - timedelta(days=1),
    )


async def _archive(db_session):
    await _set_store(
        db_session,
        access_status="archived",
        is_active=False,
        archived_at=datetime.now(UTC) - timedelta(days=1),
        subscription_status="expired",
    )


async def test_without_the_switch_an_unpaid_store_cannot_get_in(client, db_session, real_store_checks):
    await _expire_trial(db_session)

    response = await client.get("/api/v1/products")

    assert response.status_code == 401
    assert "periodo de prueba ha expirado" in response.json()["detail"]


async def test_read_only_store_can_browse(client, db_session, read_only_mode, real_store_checks):
    await client.post("/api/v1/products", json=PRODUCT)
    await _expire_trial(db_session)

    response = await client.get("/api/v1/products")

    assert response.status_code == 200
    assert response.json()["items"][0]["name"] == "Arroz"


async def test_read_only_store_cannot_write_and_gets_402(client, db_session, read_only_mode, real_store_checks):
    await _expire_trial(db_session)

    response = await client.post("/api/v1/products", json=PRODUCT)

    assert response.status_code == 402
    body = response.json()
    assert body["error"] == "subscription_read_only"
    assert body["code"] == "subscription_read_only"
    assert body["access_level"] == "read_only"
    assert body["can_pay"] is True
    assert "modo consulta" in body["detail"]


@pytest.mark.parametrize(
    ("method", "path", "json"),
    [
        ("POST", "/api/v1/sales", {"items": [], "payment_method": "efectivo"}),
        ("POST", "/api/v1/store-day/open", {"opening_cash_amount": "0"}),
        ("PATCH", "/api/v1/store", {"name": "Otra"}),
        ("POST", "/api/v1/user-invitations", {"email": "a@b.com", "role": "cashier"}),
        ("POST", "/api/v1/cash-movements", {"movement_type": "in", "amount": "1"}),
        ("DELETE", "/api/v1/store-locations/00000000-0000-0000-0000-000000000001", None),
    ],
)
async def test_read_only_blocks_writes_across_the_app(
    client, db_session, read_only_mode, real_store_checks, method, path, json
):
    await _expire_trial(db_session)

    response = await client.request(method, path, json=json)

    assert response.status_code == 402, response.text


async def test_cashier_is_told_to_ask_the_owner(client, db_session, read_only_mode, real_store_checks):
    await _expire_trial(db_session)
    user = await db_session.get(UserModel, dependencies.DEV_USER_ID)
    user.role = "cashier"
    await db_session.commit()

    response = await client.post("/api/v1/sales", json={"items": [], "payment_method": "efectivo"})

    assert response.status_code == 402
    assert response.json()["can_pay"] is False


async def test_read_only_store_can_still_pay(client, db_session, read_only_mode, real_store_checks):
    await _expire_trial(db_session)

    response = await client.post("/api/v1/billing/checkout")

    assert response.status_code == 200, response.text


async def test_read_only_store_can_still_pull_the_catalog(client, db_session, read_only_mode, real_store_checks):
    await _expire_trial(db_session)

    response = await client.post(
        "/api/v1/sync/pull",
        json={"device_id": "dev-1", "since": "2026-01-01T00:00:00Z"},
    )

    assert response.status_code == 200, response.text


async def test_me_reports_the_access_level(client, db_session, read_only_mode, real_store_checks):
    await _expire_trial(db_session)

    body = (await client.get("/api/v1/auth/me")).json()

    assert body["access_level"] == "read_only"
    assert body["can_pay"] is True
    assert body["read_only_since"] is not None


async def test_full_store_reports_full_access_and_can_write(client, db_session, read_only_mode, real_store_checks):
    await _set_store(db_session, subscription_status="active", next_billing_date=datetime.now(UTC) + timedelta(days=9))

    me = (await client.get("/api/v1/auth/me")).json()
    created = await client.post("/api/v1/products", json=PRODUCT)

    assert me["access_level"] == "full"
    assert created.status_code == 201, created.text


async def test_archived_store_only_reaches_plan_and_payments(client, db_session, read_only_mode, real_store_checks):
    await _archive(db_session)

    products = await client.get("/api/v1/products")
    status = await client.get("/api/v1/billing/status")
    store = await client.get("/api/v1/store")
    me = await client.get("/api/v1/auth/me")
    checkout = await client.post("/api/v1/billing/checkout")

    assert products.status_code == 402
    assert products.json()["code"] == "subscription_archived"
    assert status.status_code == 200
    assert store.status_code == 200
    assert me.json()["access_level"] == "archived"
    assert checkout.status_code == 200


async def test_blocked_store_cannot_get_in_even_with_read_only_mode(
    client, db_session, read_only_mode, real_store_checks
):
    await _set_store(db_session, access_status="blocked", is_active=False)

    response = await client.get("/api/v1/billing/status")

    assert response.status_code == 403
    assert response.json()["error"] == "store_blocked"


async def test_exports_are_limited_per_day_in_read_only(client, db_session, read_only_mode, real_store_checks):
    await _expire_trial(db_session)

    first = await client.get("/api/v1/exports/products.csv")
    second = await client.get("/api/v1/exports/products.csv")
    other_type = await client.get("/api/v1/exports/sales.csv")

    assert first.status_code == 200
    assert second.status_code == 429
    assert other_type.status_code == 200


async def test_exports_are_not_limited_with_full_access(client, db_session, read_only_mode, real_store_checks):
    first = await client.get("/api/v1/exports/products.csv")
    second = await client.get("/api/v1/exports/products.csv")

    assert first.status_code == 200
    assert second.status_code == 200


async def test_long_report_ranges_are_cut_in_read_only(client, db_session, read_only_mode, real_store_checks):
    await _expire_trial(db_session)

    short = await client.get("/api/v1/reports/sales?from_date=2026-11-01&to_date=2026-11-30")
    long = await client.get("/api/v1/reports/sales?from_date=2026-01-01&to_date=2026-11-30")

    assert short.status_code == 200, short.text
    assert long.status_code == 402


def _fake_sign_in(monkeypatch):
    from src.presentation.api.v1 import auth as auth_module

    response = SimpleNamespace(
        session=SimpleNamespace(access_token="tok", refresh_token="ref"),
        user=SimpleNamespace(
            id=str(dependencies.DEV_USER_ID),
            email="dev@local.dev",
            user_metadata={"store_id": str(dependencies.DEV_STORE_ID), "role": "owner"},
        ),
    )

    class FakeAuth:
        def sign_in_with_password(self, _payload):
            return response

    monkeypatch.setattr(auth_module, "get_supabase_client", lambda: SimpleNamespace(auth=FakeAuth()))


async def test_read_only_store_can_sign_in(client, db_session, monkeypatch, read_only_mode, real_store_checks):
    await _expire_trial(db_session)
    _fake_sign_in(monkeypatch)

    response = await client.post("/api/v1/auth/login", json={"email": "dev@local.dev", "password": "whatever-123"})

    assert response.status_code == 200, response.text
    assert response.json()["user"]["access_level"] == "read_only"


async def test_blocked_store_cannot_sign_in(client, db_session, monkeypatch, read_only_mode, real_store_checks):
    await _set_store(db_session, access_status="blocked", is_active=False)
    _fake_sign_in(monkeypatch)

    response = await client.post("/api/v1/auth/login", json={"email": "dev@local.dev", "password": "whatever-123"})

    assert response.status_code == 401


async def test_public_catalog_is_off_in_read_only(client, db_session, read_only_mode):
    await _set_store(db_session, storefront_enabled=True, storefront_slug="tienda-demo")
    assert (await client.get("/api/v1/public/storefront/tienda-demo")).status_code == 200

    await _expire_trial(db_session)

    assert (await client.get("/api/v1/public/storefront/tienda-demo")).status_code == 404


# --- La politica completa, ruta por ruta -------------------------------------

EXPECTED_WRITES_IN_READ_ONLY = {
    "POST /api/v1/billing/checkout",
    "PATCH /api/v1/billing/admin/stores/{store_id}/billing",
    "POST /api/v1/billing/admin/stores/{store_id}/grace",
    "POST /api/v1/billing/admin/stores/{store_id}/payments",
    "POST /api/v1/sync/push",
    "POST /api/v1/sync/pull",
}

EXPECTED_IN_ARCHIVED = {
    "GET /api/v1/auth/me",
    "GET /api/v1/auth/trial-status",
    "GET /api/v1/store",
    "GET /api/v1/billing/status",
    "GET /api/v1/billing/history",
    "POST /api/v1/billing/checkout",
    "PATCH /api/v1/billing/admin/stores/{store_id}/billing",
    "POST /api/v1/billing/admin/stores/{store_id}/grace",
    "POST /api/v1/billing/admin/stores/{store_id}/payments",
    "POST /api/v1/sync/push",
    "GET /api/v1/exports/products.csv",
    "GET /api/v1/exports/sales.csv",
    "GET /api/v1/exports/stock-movements.csv",
    "GET /api/v1/exports/cash-movements.csv",
}


def _authenticated_routes():
    def names(dependant):
        found = set()
        for sub in dependant.dependencies:
            found.add(getattr(sub.call, "__name__", ""))
            found |= names(sub)
        return found

    for route in app.routes:
        if isinstance(route, APIRoute) and "get_current_user_context" in names(route.dependant):
            for method in route.methods:
                yield method, route


def test_only_the_expected_writes_are_open_in_read_only():
    open_writes = {
        f"{method} {route.path}"
        for method, route in _authenticated_routes()
        if method not in {"GET", "HEAD", "OPTIONS"} and is_allowed("read_only", method, policy_flags(route.endpoint))
    }
    assert open_writes == EXPECTED_WRITES_IN_READ_ONLY


def test_only_the_expected_routes_are_open_when_archived():
    open_routes = {
        f"{method} {route.path}"
        for method, route in _authenticated_routes()
        if is_allowed("archived", method, policy_flags(route.endpoint))
    }
    assert open_routes == EXPECTED_IN_ARCHIVED
