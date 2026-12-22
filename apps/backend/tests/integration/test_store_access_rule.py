"""Todos los puntos de entrada usan la misma regla de acceso (store_access.py).

Antes cada peticion y el refresh solo miraban access_status: entre el vencimiento
de la prueba y el trabajo diario de las 8:00 UTC seguian pasando, mientras el
login ya fallaba. Estos tests fijan que ahora todos deciden igual.
"""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

from src.application.exceptions import UnauthorizedError
from src.application.use_cases.auth.get_current_user_context import (
    GetCurrentUserContextUseCase,
)
from src.config.settings import settings
from src.infrastructure.database.models import StoreModel
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.presentation import dependencies


async def _set_store(db_session, **values) -> None:
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    for key, value in values.items():
        setattr(store, key, value)
    await db_session.commit()


def _context_use_case(db_session) -> GetCurrentUserContextUseCase:
    return GetCurrentUserContextUseCase(UserRepository(db_session), StoreRepository(db_session))


async def test_request_context_rejects_trial_expired_before_the_daily_job(db_session):
    # access_status sigue "active": el trabajo diario todavia no la suspendio.
    await _set_store(
        db_session,
        subscription_status="trial",
        trial_expires_at=datetime.now(UTC) - timedelta(hours=1),
    )

    with pytest.raises(UnauthorizedError) as exc:
        await _context_use_case(db_session).execute({"id": str(dependencies.DEV_USER_ID)})

    assert "periodo de prueba ha expirado" in exc.value.detail


async def test_request_context_rejects_past_due_after_grace(db_session):
    await _set_store(
        db_session,
        subscription_status="past_due",
        grace_period_started_at=datetime.now(UTC) - timedelta(days=settings.GRACE_PERIOD_DAYS + 1),
    )

    with pytest.raises(UnauthorizedError) as exc:
        await _context_use_case(db_session).execute({"id": str(dependencies.DEV_USER_ID)})

    assert "falta de pago" in exc.value.detail


async def test_request_context_allows_past_due_inside_grace(db_session):
    await _set_store(
        db_session,
        subscription_status="past_due",
        grace_period_started_at=datetime.now(UTC) - timedelta(days=1),
    )

    context = await _context_use_case(db_session).execute({"id": str(dependencies.DEV_USER_ID)})

    assert context.id == dependencies.DEV_USER_ID


async def test_request_context_allows_trial_in_progress(db_session):
    await _set_store(
        db_session,
        subscription_status="trial",
        trial_expires_at=datetime.now(UTC) + timedelta(days=5),
    )

    context = await _context_use_case(db_session).execute({"id": str(dependencies.DEV_USER_ID)})

    assert context.store_id == dependencies.DEV_STORE_ID


def _fake_supabase(monkeypatch, method: str):
    from src.presentation.api.v1 import auth as auth_module

    fake_response = SimpleNamespace(
        session=SimpleNamespace(access_token="tok", refresh_token="ref"),
        user=SimpleNamespace(
            id=str(dependencies.DEV_USER_ID),
            email="dev@local.dev",
            user_metadata={
                "store_id": str(dependencies.DEV_STORE_ID),
                "store_name": "Dev Store",
                "full_name": "Dev User",
                "role": "owner",
            },
        ),
    )

    class FakeAuth:
        pass

    setattr(FakeAuth, method, lambda self, *_args: fake_response)

    class FakeSupabaseClient:
        auth = FakeAuth()

    monkeypatch.setattr(auth_module, "get_supabase_client", lambda: FakeSupabaseClient())
    monkeypatch.setattr(auth_module.settings, "DEBUG", False)


async def test_refresh_rejects_trial_expired_before_the_daily_job(client, db_session, monkeypatch):
    await _set_store(
        db_session,
        subscription_status="trial",
        trial_expires_at=datetime.now(UTC) - timedelta(hours=1),
    )
    _fake_supabase(monkeypatch, "refresh_session")

    response = await client.post("/api/v1/auth/refresh", json={"refresh_token": "some-refresh-token"})

    assert response.status_code == 401
    assert "periodo de prueba ha expirado" in response.json()["detail"]


async def test_login_rejects_trial_expired_with_the_trial_message(client, db_session, monkeypatch):
    await _set_store(
        db_session,
        subscription_status="trial",
        trial_expires_at=datetime.now(UTC) - timedelta(hours=1),
    )
    _fake_supabase(monkeypatch, "sign_in_with_password")

    response = await client.post(
        "/api/v1/auth/login",
        json={"email": "dev@local.dev", "password": "whatever-123"},
    )

    assert response.status_code == 401
    assert "periodo de prueba ha expirado" in response.json()["detail"]


async def test_login_allows_active_subscription(client, db_session, monkeypatch):
    await _set_store(
        db_session,
        subscription_status="active",
        next_billing_date=datetime.now(UTC) + timedelta(days=20),
    )
    _fake_supabase(monkeypatch, "sign_in_with_password")

    response = await client.post(
        "/api/v1/auth/login",
        json={"email": "dev@local.dev", "password": "whatever-123"},
    )

    assert response.status_code == 200, response.text
