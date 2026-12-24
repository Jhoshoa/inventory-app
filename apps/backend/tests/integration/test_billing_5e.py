"""Fase 5e (PLAN §14.12.14): el dueño se entera por correo cuando la plataforma le crea un
negocio, responde su solicitud o le suma un complemento cobrado. El correo sale después de
guardar, sin datos internos, y si falla la acción igual queda hecha."""

from uuid import UUID

import pytest
from sqlalchemy import select

from src.application.ports.email_sender import IEmailSender
from src.config.settings import settings
from src.infrastructure.database.models import StoreModel, StoreRequestModel
from src.main import app
from src.presentation import dependencies
from tests.integration.test_billing_5b import _active
from tests.integration.test_billing_5c import OWNER_EMAIL, _as_staff, _ask, _owner_membership
from tests.integration.test_memberships import STORE_ID

API = "/api/v1"
STAFF_EMAIL = "staff5a@platform.dev"


class RecordingSender(IEmailSender):
    def __init__(self, fail: bool = False):
        self.sent = []
        self.fail = fail

    @property
    def enabled(self) -> bool:
        return True

    async def send_invitation(self, **_kwargs) -> None:  # pragma: no cover
        raise AssertionError

    async def send_account_notice(self, *, to_email, notice) -> None:
        if self.fail:
            raise RuntimeError("SMTP caído")
        self.sent.append((to_email, notice))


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


def _text(notice) -> str:
    return " ".join([notice.subject, notice.title, *notice.paragraphs, *notice.details])


async def test_creating_a_store_tells_the_owner_once_without_internal_notes(client, db_session, outbox):
    await _owner_membership(db_session)
    request_id = (await _ask(client)).json()["id"]
    await _as_staff(db_session)
    body = {"request_id": request_id, "store_name": "Ferretería Sur", "plan_code": "standard", "trial_days": 15,
            "reason": "Nota interna: cliente de confianza", "idempotency_key": "create-5e-trial"}

    first = await client.post(f"{API}/platform/accounts/stores", json=body)
    again = await client.post(f"{API}/platform/accounts/stores", json=body)

    assert first.status_code == 201 and again.json()["already_applied"] is True
    assert [to for to, _ in outbox.sent] == [OWNER_EMAIL]
    notice = outbox.sent[0][1]
    assert "Ferretería Sur" in notice.subject and "prueba gratis hasta el" in _text(notice)
    assert "Nota interna" not in _text(notice) and STAFF_EMAIL not in _text(notice)
    assert notice.button_path == "/dashboard/settings/billing"


async def test_without_trial_the_email_says_until_when_to_pay(client, db_session, outbox):
    await _owner_membership(db_session)
    await _as_staff(db_session)

    created = await client.post(
        f"{API}/platform/accounts/stores",
        json={"owner_email": OWNER_EMAIL, "store_name": "Kiosco Norte", "plan_code": "standard", "trial_days": 0,
              "pay_days": 5, "reason": "Sin prueba", "idempotency_key": "create-5e-notrial"},
    )

    assert created.status_code == 201
    assert "Págalo hasta el" in _text(outbox.sent[0][1])


async def test_a_rejection_sends_the_answer_and_a_refused_decision_sends_nothing(client, db_session, outbox):
    request_id = (await _ask(client)).json()["id"]
    await _as_staff(db_session)

    approve_new_store = await client.post(f"{API}/platform/store-requests/{request_id}/decide", json={"approve": True, "note": "Ok, listo"})
    assert approve_new_store.status_code == 409 and outbox.sent == []

    reject = await client.post(f"{API}/platform/store-requests/{request_id}/decide", json={"approve": False, "note": "Falta el NIT"})

    assert reject.status_code == 200
    (to, notice), = outbox.sent
    assert to == OWNER_EMAIL and notice.subject == "Respuesta a tu solicitud"
    assert notice.details == ("Respuesta: Falta el NIT",) and "Ferretería Sur" in _text(notice)
    assert STAFF_EMAIL not in _text(notice)


async def test_approving_a_feature_request_names_the_feature_and_the_store(client, db_session, outbox):
    asked = await client.post(f"{API}/billing/requests", json={"kind": "feature", "feature_key": "consolidated_reports"})
    assert asked.status_code == 201, asked.text
    await _as_staff(db_session)

    done = await client.post(f"{API}/platform/store-requests/{asked.json()['id']}/decide", json={"approve": True, "note": "Activada"})

    assert done.status_code == 200
    notice = outbox.sent[0][1]
    store = await db_session.get(StoreModel, STORE_ID)
    assert notice.subject == "Tu solicitud fue aprobada"
    assert "la función Reportes consolidados" in _text(notice) and store.name in _text(notice)


async def test_a_charged_add_on_tells_who_pays_once_and_a_gift_tells_nobody(client, db_session, outbox):
    await _active(db_session, days_left=10)
    await _as_staff(db_session)
    await client.put(f"{API}/platform/features/consolidated_reports/price", json={"monthly_price": "20", "reason": "Lanzamiento"})
    url = f"{API}/platform/stores/{STORE_ID}/features/consolidated_reports"

    gift = await client.put(url, json={"mode": "on", "reason": "Regalo"})
    assert gift.status_code == 200 and outbox.sent == []

    charged = await client.put(url, json={"mode": "on", "reason": "Lo pidió", "charged": True, "prorate_now": True})
    again = await client.put(url, json={"mode": "on", "reason": "Lo pidió otra vez", "charged": True, "prorate_now": True})

    assert charged.status_code == 200 and again.status_code == 200
    (to, notice), = outbox.sent
    assert to == OWNER_EMAIL
    assert "Bs 20,00 al mes" in _text(notice)
    amount = charged.json()["charge_amount"].replace(".", ",")
    assert f"Hoy se cargaron Bs {amount}" in _text(notice)


async def test_requests_carry_the_feature_name_from_the_catalog(client, db_session):
    options = (await client.get(f"{API}/billing/feature-options")).json()
    assert {"key": "transfers", "name": "Transferencias"}.items() <= next(o for o in options if o["key"] == "transfers").items()

    asked = await client.post(f"{API}/billing/requests", json={"kind": "feature", "feature_key": "transfers"})
    assert asked.json()["feature_name"] == "Transferencias"
    assert (await client.get(f"{API}/billing/requests")).json()[0]["feature_name"] == "Transferencias"
    await _as_staff(db_session)
    item = (await client.get(f"{API}/platform/store-requests")).json()["items"][0]
    assert item["feature_name"] == "Transferencias"


async def test_a_failing_email_does_not_undo_anything(client, db_session):
    app.dependency_overrides[dependencies.get_email_sender] = lambda: RecordingSender(fail=True)
    try:
        await _owner_membership(db_session)
        await _as_staff(db_session)
        created = await client.post(
            f"{API}/platform/accounts/stores",
            json={"owner_email": OWNER_EMAIL, "store_name": "Kiosco Este", "plan_code": "standard", "trial_days": 10,
                  "reason": "Prueba de correo", "idempotency_key": "create-5e-fail"},
        )
    finally:
        app.dependency_overrides.pop(dependencies.get_email_sender, None)

    assert created.status_code == 201
    assert await db_session.get(StoreModel, UUID(created.json()["store_id"])) is not None
    record = (await db_session.execute(select(StoreRequestModel).where(StoreRequestModel.idempotency_key == "create-5e-fail"))).scalar_one()
    assert record.status == "approved"
