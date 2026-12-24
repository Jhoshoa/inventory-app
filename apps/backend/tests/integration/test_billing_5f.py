"""Fase 5f (PLAN §14.12.15): el equipo se entera de una solicitud nueva y el dueño de un
cargo nuevo (cambio de plan proporcional o cargo a mano), por correo y una sola vez."""

from uuid import UUID

import pytest

from src.config.settings import settings
from src.infrastructure.database.models import UserModel
from src.main import app
from src.presentation import dependencies
from tests.integration.test_billing_5a import STAFF_STORE
from tests.integration.test_billing_5b import _active
from tests.integration.test_billing_5c import OWNER_EMAIL, _as, _as_staff
from tests.integration.test_billing_5e import RecordingSender, _text
from tests.integration.test_memberships import STORE_ID

API = "/api/v1"
STAFF_EMAIL = "staff5a@platform.dev"


@pytest.fixture(autouse=True)
def released(monkeypatch):
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")


@pytest.fixture
def outbox():
    recording = RecordingSender()
    app.dependency_overrides[dependencies.get_email_sender] = lambda: recording
    yield recording
    app.dependency_overrides.pop(dependencies.get_email_sender, None)


async def test_a_new_request_tells_the_team_that_answers_but_not_support(client, db_session, outbox):
    owner = await _as_staff(db_session)
    db_session.add(UserModel(id=UUID(int=7301), email="soporte5f@platform.dev", role="owner", store_id=STAFF_STORE,
                             is_active=True, platform_role="support"))
    await db_session.commit()
    _as(owner)

    asked = await client.post(
        f"{API}/billing/requests", json={"kind": "more_branches", "branches_wanted": 2, "note": "Abrimos en El Alto"}
    )

    assert asked.status_code == 201, asked.text
    (to, notice), = outbox.sent
    assert to == STAFF_EMAIL
    assert notice.subject == "Solicitud nueva: más sucursales (2)"
    assert OWNER_EMAIL in _text(notice) and notice.details == ("Nota del dueño: Abrimos en El Alto",)
    assert notice.button_path == "/plataforma/solicitudes"


async def test_a_prorated_plan_change_tells_the_owner_with_its_math(client, db_session, outbox):
    await _active(db_session, days_left=10)
    await _as_staff(db_session)

    changed = await client.patch(
        f"{API}/platform/stores/{STORE_ID}/plan",
        json={"plan_code": "multi_branch", "change_mode": "prorated", "reason": "Nota interna: pidió sucursales"},
    )

    assert changed.status_code == 200, changed.text
    amount = changed.json()["charge_amount"]
    (to, notice), = outbox.sent
    assert to == OWNER_EMAIL
    assert f"Bs {amount.replace('.', ',')}" in notice.subject
    assert "Cambio al plan Multi-sucursal" in _text(notice) and "÷" in _text(notice)
    assert "Nota interna" not in _text(notice)


async def test_a_manual_charge_tells_the_owner_once(client, db_session, outbox):
    await _active(db_session)
    await _as_staff(db_session)
    body = {"concept": "Ajuste de diciembre", "amount": "12.50", "reason": "Nota interna: acordado", "idempotency_key": "k-5f-once"}

    first = await client.post(f"{API}/platform/stores/{STORE_ID}/charges", json=body)
    again = await client.post(f"{API}/platform/stores/{STORE_ID}/charges", json=body)

    assert first.status_code == 201 and again.json()["created"] is False
    (to, notice), = outbox.sent
    assert to == OWNER_EMAIL
    assert notice.subject == "Nuevo cargo en tu cuenta: Bs 12,50"
    assert "Ajuste de diciembre" in _text(notice) and "Nota interna" not in _text(notice)


async def test_a_plan_change_from_the_next_period_sends_nothing(client, db_session, outbox):
    await _active(db_session, days_left=10)
    await _as_staff(db_session)

    changed = await client.patch(
        f"{API}/platform/stores/{STORE_ID}/plan", json={"plan_code": "multi_branch", "change_mode": "next_period", "reason": "Cambio"}
    )

    assert changed.status_code == 200 and changed.json()["charge_amount"] is None
    assert outbox.sent == []
