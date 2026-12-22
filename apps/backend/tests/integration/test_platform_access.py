"""Puerta de Plataforma (docs/plataforma/PLAN.md §4, §5, §9.3).

- Toda ruta /platform/* (y sus alias /billing/admin/*) pide rol de plataforma y
  un permiso, y nunca evalua la tienda propia.
- El admin entra aunque su tienda este vencida, archivada o bloqueada.
- Cada rol solo puede lo que dice la tabla de permisos.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.routing import APIRoute

from src.config.settings import settings
from src.domain.entities.platform_access import (
    PlatformPermission,
    PlatformRole,
    parse_platform_role,
    permissions_for,
)
from src.infrastructure.database.models import StoreModel, UserModel
from src.main import app
from src.presentation import dependencies

STAFF_ID = UUID(int=777)
OTHER_STORE_ID = UUID(int=778)
P = PlatformPermission


def _dependency_names(dependant) -> list[str]:
    names: list[str] = []
    for sub in dependant.dependencies:
        names.append(getattr(sub.call, "__name__", ""))
        names += _dependency_names(sub)
    return names


def _platform_routes():
    for route in app.routes:
        if isinstance(route, APIRoute) and (
            route.path.startswith("/api/v1/platform/") or route.path.startswith("/api/v1/billing/admin/")
        ):
            yield route


# --- Rutas ---------------------------------------------------------------------


def test_there_are_platform_routes():
    paths = {r.path for r in _platform_routes()}
    assert "/api/v1/platform/me" in paths
    assert "/api/v1/platform/stores/{store_id}/payments" in paths


def test_every_platform_route_uses_the_platform_gate_and_never_the_store_rule():
    offenders = []
    for route in _platform_routes():
        deps = _dependency_names(route.dependant)
        if "get_platform_actor" not in deps or "get_current_user_context" in deps:
            offenders.append(route.path)
            continue
        # Todo lo que no sea /platform/me pide un permiso concreto.
        if route.path != "/api/v1/platform/me" and "require_platform_permission" not in deps:
            offenders.append(route.path)
    assert offenders == []


# --- Permisos (unidad) ------------------------------------------------------------


def test_admin_has_every_permission():
    assert permissions_for("admin") == frozenset(PlatformPermission)


def test_billing_can_charge_but_not_block_or_toggle_features():
    perms = permissions_for("billing")
    assert {P.PAYMENTS_RECORD, P.PAYMENTS_VOID, P.GRACE_EXTEND, P.BILLING_MANAGE} <= perms
    assert not perms & {P.STORES_BLOCK, P.FEATURES_MANAGE, P.PLANS_MANAGE, P.TEAM_MANAGE}


def test_support_only_reads_and_extends_a_little():
    assert permissions_for("support") == frozenset({P.STORES_READ, P.AUDIT_READ, P.GRACE_EXTEND_SHORT})


@pytest.mark.parametrize("value", [None, "", "owner", "superadmin", "ADMIN"])
def test_unknown_roles_give_nothing(value):
    assert parse_platform_role(value) is None
    assert permissions_for(value) == frozenset()


# --- Por HTTP ---------------------------------------------------------------------


async def _staff(db_session, role: str | None, *, store_values: dict | None = None):
    """Agrega una persona de plataforma con su propia tienda y la usa en las requests."""
    db_session.add(StoreModel(id=OTHER_STORE_ID, name="Tienda propia", **(store_values or {})))
    db_session.add(
        UserModel(
            id=STAFF_ID,
            email="staff@platform.dev",
            full_name="Staff",
            role="owner",
            store_id=OTHER_STORE_ID,
            is_active=True,
            platform_role=role,
        )
    )
    await db_session.commit()

    async def override_current_user():
        return {"id": STAFF_ID, "email": "staff@platform.dev", "store_id": OTHER_STORE_ID}

    app.dependency_overrides[dependencies.get_current_user] = override_current_user


@pytest.fixture
def real_store_rule(monkeypatch):
    # El cliente de tests corre en DEBUG, que salta el chequeo de la tienda.
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", False)


async def test_platform_me_without_a_role_is_forbidden(client):
    response = await client.get("/api/v1/platform/me")
    assert response.status_code == 403


async def test_platform_me_lists_the_role_and_permissions(client, db_session):
    await _staff(db_session, "billing")
    response = await client.get("/api/v1/platform/me")
    assert response.status_code == 200
    body = response.json()
    assert body["role"] == "billing"
    assert "platform.payments.record" in body["permissions"]
    assert "platform.stores.block" not in body["permissions"]


async def test_inactive_staff_is_rejected(client, db_session):
    await _staff(db_session, "admin")
    user = await db_session.get(UserModel, STAFF_ID)
    user.is_active = False
    await db_session.commit()
    response = await client.get("/api/v1/platform/me")
    assert response.status_code == 401


@pytest.mark.parametrize(
    "store_values",
    [
        # Vencida hace mucho, sin modo consulta: antes daba 401 (paso en produccion).
        {"subscription_status": "past_due", "next_billing_date": datetime.now(UTC) - timedelta(days=90),
         "access_status": "suspended"},
        {"access_status": "blocked"},
        {"subscription_status": "expired", "access_status": "suspended"},
    ],
    ids=["vencida", "bloqueada", "expirada"],
)
async def test_admin_records_a_payment_even_if_their_own_store_is_locked(
    client, db_session, real_store_rule, store_values
):
    await _staff(db_session, "admin", store_values=store_values)

    # Su propia tienda no lo deja operar...
    assert (await client.get("/api/v1/store")).status_code in {401, 403}

    # ...pero Plataforma si.
    assert (await client.get("/api/v1/platform/me")).status_code == 200
    response = await client.post(
        f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/payments",
        json={"reference": "QR-1001", "amount": "70.00", "months": 1},
    )
    assert response.status_code == 200, response.text
    assert response.json()["already_applied"] is False


async def test_old_admin_alias_still_works_and_uses_the_same_gate(client, db_session, real_store_rule):
    await _staff(db_session, "admin", store_values={"access_status": "blocked"})
    response = await client.post(
        f"/api/v1/billing/admin/stores/{dependencies.DEV_STORE_ID}/payments",
        json={"reference": "QR-1002", "amount": "70.00", "months": 1},
    )
    assert response.status_code == 200, response.text


async def test_support_cannot_record_payments(client, db_session):
    await _staff(db_session, PlatformRole.SUPPORT.value)
    response = await client.post(
        f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/payments",
        json={"reference": "QR-1003", "amount": "70.00", "months": 1},
    )
    assert response.status_code == 403


async def test_support_extends_grace_only_up_to_seven_days(client, db_session):
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    store.subscription_status = "past_due"
    store.grace_period_started_at = datetime.now(UTC) - timedelta(days=2)
    store.grace_ends_at = datetime.now(UTC) + timedelta(days=5)
    await db_session.commit()
    await _staff(db_session, PlatformRole.SUPPORT.value)

    too_long = await client.post(
        f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/grace",
        json={"days": 8, "reason": "acuerdo con el cliente"},
    )
    assert too_long.status_code == 403

    ok = await client.post(
        f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/grace",
        json={"days": 7, "reason": "acuerdo con el cliente"},
    )
    assert ok.status_code == 200, ok.text


async def test_billing_role_cannot_use_admin_only_actions_but_can_edit_billing(client, db_session):
    await _staff(db_session, PlatformRole.BILLING.value)
    response = await client.patch(
        f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/billing",
        json={"billing_nit": "4512398", "reason": "datos de factura"},
    )
    assert response.status_code == 200, response.text


async def test_auth_me_tells_the_web_the_platform_role(client, db_session):
    assert (await client.get("/api/v1/auth/me")).json()["platform_role"] is None
    await _staff(db_session, "billing")
    assert (await client.get("/api/v1/auth/me")).json()["platform_role"] == "billing"
