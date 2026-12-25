"""Bandeja Por cobrar (PLAN.md §6.4): "Pagar ahora" abre una solicitud (una por
tienda) y avisa por correo al personal de cobro una sola vez; el pago la cierra
sola; se puede descartar con nota."""

from uuid import UUID

import pytest

from src.application.ports.email_sender import IEmailSender
from src.infrastructure.database.models import PaymentRequestModel, StoreModel
from src.infrastructure.services.email.templates import payment_request_email
from src.main import app
from src.presentation import dependencies
from tests.people import person

STORE = dependencies.DEV_STORE_ID
STAFF = {"admin": UUID(int=6001), "billing": UUID(int=6002), "support": UUID(int=6003)}


class RecordingSender(IEmailSender):
    def __init__(self):
        self.requests: list[tuple[str, str]] = []

    @property
    def enabled(self) -> bool:
        return True

    async def send_invitation(self, **_kwargs) -> None:  # pragma: no cover
        raise AssertionError

    async def send_payment_request(self, *, to_email, store_name, requested_by) -> None:
        self.requests.append((to_email, store_name))


@pytest.fixture
async def sender(db_session):
    other_store = UUID(int=6100)
    db_session.add(StoreModel(id=other_store, name="Tienda del personal"))
    for role, user_id in STAFF.items():
        db_session.add_all(
            person(id=user_id, email=f"{role}@platform.dev", role="owner", store_id=other_store,
                      is_active=True, platform_role=role)
        )
    db_session.add_all(
        person(id=UUID(int=6004), email="inactivo@platform.dev", role="owner", store_id=other_store,
                  is_active=False, platform_role="admin")
    )
    await db_session.commit()
    recording = RecordingSender()
    app.dependency_overrides[dependencies.get_email_sender] = lambda: recording
    return recording


def _as(user_id: UUID):
    async def current():
        return {"id": user_id, "email": "x@platform.dev", "store_id": STORE}

    app.dependency_overrides[dependencies.get_current_user] = current


def _as_owner():
    async def current():
        return {"id": dependencies.DEV_USER_ID, "email": "dev@local.dev", "store_id": STORE}

    app.dependency_overrides[dependencies.get_current_user] = current


async def test_pay_now_opens_one_request_and_emails_billing_staff_once(client, sender):
    first = await client.post("/api/v1/billing/checkout")
    again = await client.post("/api/v1/billing/checkout")

    assert first.status_code == again.status_code == 200
    assert first.json()["request_open"] is True
    # Admin y cobranza (pueden registrar pagos); ni soporte ni inactivos. Una sola vez.
    assert sorted(to for to, _ in sender.requests) == ["admin@platform.dev", "billing@platform.dev"]
    assert {store for _, store in sender.requests} == {"Dev Store"}

    _as(STAFF["support"])
    inbox = await client.get("/api/v1/platform/payment-requests")
    assert inbox.status_code == 200
    [item] = inbox.json()["items"]
    assert item["store_name"] == "Dev Store"
    assert item["requested_by_email"] == "dev@local.dev"
    # Precio vigente del plan (Estándar, Bs 70), aunque nunca haya pagado.
    assert item["suggested_monthly_amount"] == "70.00"


async def test_recording_the_payment_closes_the_request(client, db_session, sender):
    await client.post("/api/v1/billing/checkout")
    _as(STAFF["billing"])

    paid = await client.post(
        f"/api/v1/platform/stores/{STORE}/payments", json={"reference": "QR-31", "amount": "210.00", "months": 3}
    )

    assert paid.status_code == 200
    assert (await client.get("/api/v1/platform/payment-requests")).json()["items"] == []
    closed = (await client.get("/api/v1/platform/payment-requests", params={"status": "paid"})).json()["items"]
    assert len(closed) == 1

    # La siguiente solicitud sugiere el monto mensual del ultimo pago.
    _as_owner()
    await client.post("/api/v1/billing/checkout")
    _as(STAFF["billing"])
    [item] = (await client.get("/api/v1/platform/payment-requests")).json()["items"]
    assert item["suggested_monthly_amount"] == "70.00"
    assert len(sender.requests) == 4  # dos personas x dos solicitudes


async def test_dismissing_needs_a_note_and_permission(client, db_session, sender):
    await client.post("/api/v1/billing/checkout")
    request_id = (await db_session.execute(PaymentRequestModel.__table__.select())).first().id

    _as(STAFF["support"])
    assert (
        await client.post(f"/api/v1/platform/payment-requests/{request_id}/dismiss", json={"note": "pagara el lunes"})
    ).status_code == 403

    _as(STAFF["admin"])
    assert (await client.post(f"/api/v1/platform/payment-requests/{request_id}/dismiss", json={})).status_code == 422
    ok = await client.post(f"/api/v1/platform/payment-requests/{request_id}/dismiss", json={"note": "pagara el lunes"})
    assert ok.status_code == 200
    again = await client.post(
        f"/api/v1/platform/payment-requests/{request_id}/dismiss", json={"note": "pagara el lunes"}
    )
    assert again.status_code == 409
    assert (await client.get("/api/v1/platform/payment-requests")).json()["items"] == []
    log = (await client.get("/api/v1/platform/audit")).json()["items"]
    assert log[0]["action"] == "payment_request.dismissed"
    assert log[0]["reason"] == "pagara el lunes"


async def test_exempt_stores_do_not_open_requests(client, db_session, sender):
    store = await db_session.get(StoreModel, STORE)
    store.billing_exempt = True
    await db_session.commit()

    response = await client.post("/api/v1/billing/checkout")

    assert response.json()["request_open"] is False
    assert sender.requests == []


def test_payment_request_email_links_to_the_queue_and_escapes_names():
    content = payment_request_email(
        store_name="Tienda <b>Rosa</b>",
        requested_by="rosa@x.com",
        panel_url="https://app.test/plataforma/por-cobrar",
        logo_url="https://app.test/logo.png",
        site_url="https://app.test",
    )
    assert content.subject == "Por cobrar: Tienda <b>Rosa</b>"
    assert "https://app.test/plataforma/por-cobrar" in content.html
    assert "<b>Rosa</b>" not in content.html
    assert "rosa@x.com" in content.text
