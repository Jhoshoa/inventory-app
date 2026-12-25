"""Lecturas del panel (PLAN.md §6.1-§6.3, §6.5) y la zona de cuidado.

Solo datos de cobro y conteos: la ficha nunca trae productos ni ventas.
"""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest

from src.config.settings import settings
from src.infrastructure.database.models import (
    BillingPaymentModel,
    HeldSyncChangeModel,
    PaymentRequestModel,
    ProductModel,
    SaleModel,
    StoreModel,
    UserModel,
)
from src.main import app
from src.presentation import dependencies
from tests.people import person

NOW = datetime.now(UTC)
STAFF_ID = UUID(int=7001)
STAFF_STORE = UUID(int=7000)
DEV = dependencies.DEV_STORE_ID
GRACE_ID, READ_ONLY_ID, EXEMPT_ID, DUE_ID, TRIAL_ID = (UUID(int=7100 + i) for i in range(5))


@pytest.fixture(autouse=True)
def _switch_on(monkeypatch):
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 7)
    monkeypatch.setattr(settings, "STORE_ARCHIVE_AFTER_SUSPENDED_DAYS", 90)


def _payment(store_id, reference, amount, months, *, days_ago=1, status="confirmed"):
    return BillingPaymentModel(
        id=uuid4(), store_id=store_id, reference=reference, amount=Decimal(amount), currency="BOB", months=months,
        paid_at=NOW - timedelta(days=days_ago), recorded_by_email="admin@platform.dev",
        created_at=NOW - timedelta(days=days_ago), status=status, method="qr",
    )


@pytest.fixture
async def world(db_session):
    """Una tienda en cada estado y una persona de plataforma con rol a eleccion."""
    s = db_session
    s.add(StoreModel(id=STAFF_STORE, name="Tienda del admin", billing_exempt=True))
    s.add(StoreModel(id=GRACE_ID, name="Libreria Andes", subscription_status="past_due",
                     next_billing_date=NOW - timedelta(days=2), grace_period_started_at=NOW - timedelta(days=2),
                     grace_ends_at=NOW + timedelta(days=5), phone="70011122"))
    s.add(StoreModel(id=READ_ONLY_ID, name="Minimarket El Sol", subscription_status="past_due",
                     next_billing_date=NOW - timedelta(days=95), grace_period_started_at=NOW - timedelta(days=95),
                     grace_ends_at=NOW - timedelta(days=88), access_status="suspended", is_active=False,
                     suspended_at=NOW - timedelta(days=88), read_only_since=NOW - timedelta(days=88)))
    s.add(StoreModel(id=EXEMPT_ID, name="Tienda Gratis", billing_exempt=True, subscription_status="active"))
    s.add(StoreModel(id=DUE_ID, name="Bazar Sofia", subscription_status="active",
                     next_billing_date=NOW + timedelta(days=3), billing_nit="4512398"))
    s.add(StoreModel(id=TRIAL_ID, name="Kiosko Nuevo", subscription_status="trial",
                     trial_expires_at=NOW + timedelta(days=18)))
    s.add_all(person(id=UUID(int=7201), email="rosa@sofia.bo", full_name="Sofia Rojas", role="owner",
                    store_id=DUE_ID, is_active=True))
    s.add_all(person(id=UUID(int=7202), email="caja@sofia.bo", role="cashier", store_id=DUE_ID, is_active=True))
    s.add_all(person(id=STAFF_ID, email="staff@platform.dev", role="owner", store_id=STAFF_STORE, is_active=True,
                    platform_role="admin"))
    # Primero tiendas y personas: sin relaciones, SQLAlchemy no ordena los INSERT por clave foranea.
    await s.flush()
    s.add(_payment(DUE_ID, "QR-1", "210.00", 3, days_ago=2))
    s.add(_payment(DUE_ID, "QR-0", "150.00", 1, days_ago=40))
    s.add(_payment(GRACE_ID, "QR-5", "60.00", 1, days_ago=35))
    s.add(_payment(GRACE_ID, "QR-6", "999.00", 1, days_ago=1, status="voided"))
    s.add(PaymentRequestModel(id=uuid4(), store_id=GRACE_ID, requested_by_email="dueno@andes.bo",
                              requested_at=NOW - timedelta(hours=5)))
    s.add(ProductModel(id=uuid4(), store_id=DUE_ID, name="Cuaderno secreto", price=Decimal("5")))
    s.add(SaleModel(id=uuid4(), store_id=DUE_ID, total=Decimal("5"), created_at=NOW - timedelta(days=1)))
    s.add(HeldSyncChangeModel(id=uuid4(), store_id=GRACE_ID, device_id="d1", client_change_id="c1", entity="sale",
                              operation="create", entity_id=uuid4(), payload={}, client_created_at=NOW))
    await s.commit()

    async def as_staff():
        return {"id": STAFF_ID, "email": "staff@platform.dev", "store_id": STAFF_STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_staff

    async def set_role(role):
        user = await s.get(UserModel, STAFF_ID)
        user.platform_role = role
        await s.commit()

    return set_role


async def test_store_list_has_states_counts_and_requested_first(client, world):
    response = await client.get("/api/v1/platform/stores")

    assert response.status_code == 200
    body = response.json()
    states = {item["name"]: item["state"] for item in body["items"]}
    assert states["Libreria Andes"] == "grace"
    assert states["Minimarket El Sol"] == "read_only"
    assert states["Tienda Gratis"] == "exempt"
    assert states["Bazar Sofia"] == "due_soon"
    assert states["Kiosko Nuevo"] == "trial"
    assert body["counts"]["exempt"] == 2  # incluye la del admin
    assert body["counts"]["requested"] == 1
    assert body["items"][0]["name"] == "Libreria Andes"  # pidio pagar: primero
    assert body["items"][0]["open_request_at"] is not None

    sofia = next(i for i in body["items"] if i["name"] == "Bazar Sofia")
    assert sofia["owner_email"] == "rosa@sofia.bo"
    assert sofia["monthly_amount"] == "70.00"  # ultimo pago: 210 / 3
    assert sofia["last_payment"]["months"] == 3
    assert sofia["users"] == 2
    # El anulado no cuenta como ultimo pago.
    andes = next(i for i in body["items"] if i["name"] == "Libreria Andes")
    assert andes["last_payment"]["amount"] == "60.00"


async def test_store_list_filters_and_search(client, world):
    by_state = (await client.get("/api/v1/platform/stores", params={"state": "read_only"})).json()
    assert [i["name"] for i in by_state["items"]] == ["Minimarket El Sol"]
    assert by_state["total"] == 1

    for q in ["rosa@sofia", "4512398", "BAZAR", "Sofia Rojas"]:
        found = (await client.get("/api/v1/platform/stores", params={"q": q})).json()["items"]
        assert [i["name"] for i in found] == ["Bazar Sofia"], q

    requested = (await client.get("/api/v1/platform/stores", params={"requested": "true"})).json()["items"]
    assert [i["name"] for i in requested] == ["Libreria Andes"]

    page = (await client.get("/api/v1/platform/stores", params={"limit": 2, "offset": 0})).json()
    assert len(page["items"]) == 2 and page["total"] >= 7


async def test_store_detail_has_counts_but_no_business_data(client, world):
    response = await client.get(f"/api/v1/platform/stores/{DUE_ID}")

    assert response.status_code == 200
    body = response.json()
    assert body["health"] == {"products": 1, "sales_30d": 1, "users": 2, "last_sale_at": body["health"]["last_sale_at"]}
    assert body["owners"] == [{"full_name": "Sofia Rojas", "email": "rosa@sofia.bo"}]
    assert body["billing_nit"] == "4512398"
    assert "Cuaderno secreto" not in response.text

    read_only = (await client.get(f"/api/v1/platform/stores/{READ_ONLY_ID}")).json()
    archive_at = datetime.fromisoformat(read_only["archive_at"])
    assert archive_at == pytest.approx(NOW + timedelta(days=2), abs=timedelta(minutes=1))

    assert (await client.get(f"/api/v1/platform/stores/{uuid4()}")).status_code == 404


async def test_store_payments_mark_only_the_voidable_one(client, world, db_session):
    # Un pago registrado por la app guarda la foto previa: ese se puede anular.
    paid = await client.post(
        f"/api/v1/platform/stores/{DUE_ID}/payments",
        json={"reference": "QR-9", "amount": "70.00", "months": 1, "paid_at": (NOW - timedelta(days=50)).isoformat()},
    )
    assert paid.status_code == 200

    items = (await client.get(f"/api/v1/platform/stores/{DUE_ID}/payments")).json()["items"]
    voidable = {i["reference"]: i["can_void"] for i in items}
    assert voidable == {"QR-9": True, "QR-1": False, "QR-0": False}
    # El que se registró último va primero, aunque su fecha de pago sea anterior.
    assert [i["reference"] for i in items] == ["QR-9", "QR-1", "QR-0"]

    andes = (await client.get(f"/api/v1/platform/stores/{GRACE_ID}/payments")).json()["items"]
    voided = next(i for i in andes if i["reference"] == "QR-6")
    assert voided["status"] == "voided" and voided["can_void"] is False


async def test_payment_preview(client, world):
    response = await client.get(f"/api/v1/platform/stores/{GRACE_ID}/payment-preview", params={"months": 3})

    assert response.status_code == 200
    body = response.json()
    assert body["held_sales"] == 1
    assert body["suggested_amount"] == "210.00"  # precio del plan × 3, no el último pago
    assert body["currently"] == "grace"
    # En gracia: el periodo corre desde su fecha de cobro de siempre.
    expected = NOW - timedelta(days=2)
    assert datetime.fromisoformat(body["next_billing_date"]).month == ((expected.month + 2) % 12) + 1

    exempt = await client.get(f"/api/v1/platform/stores/{EXEMPT_ID}/payment-preview")
    assert exempt.status_code == 409


async def test_overview_numbers(client, world):
    await client.post(
        f"/api/v1/platform/stores/{DUE_ID}/payments", json={"reference": "QR-10", "amount": "70.00", "months": 1}
    )

    response = await client.get("/api/v1/platform/overview")

    assert response.status_code == 200
    body = response.json()
    assert body["open_requests"] == 1
    assert body["stale_requests"] == 0  # la solicitud tiene 5 horas
    assert body["counts"]["grace"] == 1 and body["counts"]["read_only"] == 1
    assert [s["name"] for s in body["archiving_soon"]] == ["Minimarket El Sol"]
    # Pagan: Bazar Sofia y Libreria Andes (en gracia), las dos con el precio del plan.
    assert body["paying_stores"] == 2
    assert body["expected_monthly"] == "140.00"
    assert body["recent"][0]["action"] == "payment.recorded"
    assert body["recent"][0]["store_name"] == "Bazar Sofia"


async def test_history_is_internal_and_owner_cannot_read_it(client, world):
    await client.post(f"/api/v1/platform/stores/{GRACE_ID}/grace", json={"days": 2, "reason": "Acuerdo telefonico"})
    items = (await client.get(f"/api/v1/platform/stores/{GRACE_ID}/history")).json()["items"]
    assert items[0]["reason"] == "Acuerdo telefonico"
    assert items[0]["changed_by_email"] == "staff@platform.dev"

    async def as_owner():
        return {"id": dependencies.DEV_USER_ID, "email": "dev@local.dev", "store_id": DEV}

    app.dependency_overrides[dependencies.get_current_user] = as_owner
    for path in ["/api/v1/platform/stores", f"/api/v1/platform/stores/{GRACE_ID}/history", "/api/v1/platform/overview"]:
        assert (await client.get(path)).status_code == 403, path


async def test_block_needs_the_exact_name_and_unblock_restores(client, world):
    wrong = await client.post(f"/api/v1/platform/stores/{DUE_ID}/block", json={"reason": "Datos falsos", "confirm_name": "Bazar"})
    assert wrong.status_code == 400

    ok = await client.post(
        f"/api/v1/platform/stores/{DUE_ID}/block", json={"reason": "Datos falsos", "confirm_name": " bazar sofia "}
    )
    assert ok.status_code == 200
    detail = (await client.get(f"/api/v1/platform/stores/{DUE_ID}")).json()
    assert detail["state"] == "blocked"
    again = await client.post(f"/api/v1/platform/stores/{DUE_ID}/block", json={"reason": "x" * 5, "confirm_name": "Bazar Sofia"})
    assert again.status_code == 409

    unblocked = await client.post(f"/api/v1/platform/stores/{DUE_ID}/unblock", json={"reason": "Verificado"})
    assert unblocked.status_code == 200
    assert (await client.get(f"/api/v1/platform/stores/{DUE_ID}")).json()["state"] == "due_soon"
    actions = [e["action"] for e in (await client.get("/api/v1/platform/audit")).json()["items"]]
    assert actions[:2] == ["store.unblocked", "store.blocked"]


async def test_billing_role_cannot_block(client, world):
    await world("billing")
    response = await client.post(
        f"/api/v1/platform/stores/{DUE_ID}/block", json={"reason": "Datos falsos", "confirm_name": "Bazar Sofia"}
    )
    assert response.status_code == 403
    assert (await client.get("/api/v1/platform/stores")).status_code == 200


async def test_requests_waiting_a_week_are_flagged_not_closed(client, world, db_session):
    # D-P6: queda en la bandeja con aviso; ningun proceso la cierra.
    db_session.add(PaymentRequestModel(id=uuid4(), store_id=DUE_ID, requested_by_email="rosa@sofia.bo",
                                       requested_at=NOW - timedelta(days=8)))
    await db_session.commit()

    body = (await client.get("/api/v1/platform/overview")).json()
    assert (body["open_requests"], body["stale_requests"]) == (2, 1)
    items = (await client.get("/api/v1/platform/payment-requests", params={"status": "open"})).json()["items"]
    assert [i["store_name"] for i in items] == ["Bazar Sofia", "Libreria Andes"]  # la mas antigua primero


async def test_store_list_filters_by_feature_and_inactivity_and_exports_csv(client, world, db_session):
    from sqlalchemy import update

    from src.infrastructure.database.models import StoreFeatureModel

    # Libreria Andes: multi_branch prendida a mano; vieja y sin ventas -> sin actividad.
    db_session.add(StoreFeatureModel(id=uuid4(), store_id=GRACE_ID, feature="multi_branch", enabled=True))
    await db_session.execute(
        update(StoreModel).where(StoreModel.id == GRACE_ID).values(created_at=NOW - timedelta(days=60))
    )
    await db_session.commit()

    by_feature = (await client.get("/api/v1/platform/stores", params={"feature": "multi_branch"})).json()
    assert [i["name"] for i in by_feature["items"]] == ["Libreria Andes"]
    assert (await client.get("/api/v1/platform/stores", params={"feature": "nope"})).status_code == 400

    inactive = (await client.get("/api/v1/platform/stores", params={"inactive": "true"})).json()
    names = {i["name"] for i in inactive["items"]}
    assert "Libreria Andes" in names and "Bazar Sofia" not in names  # vendio ayer
    assert inactive["counts"]["inactive"] == len(names)

    exported = await client.get("/api/v1/platform/stores", params={"format": "csv", "limit": 1})
    assert exported.status_code == 200
    assert "tiendas-" in exported.headers["content-disposition"]
    lines = exported.text.lstrip("\ufeff").strip().splitlines()
    assert lines[0].startswith("Tienda,Estado,Plan")
    total = (await client.get("/api/v1/platform/stores")).json()["total"]
    assert total > 1 and len(lines) == 1 + total  # todas, sin paginar (limit no cuenta)
    sofia = next(line for line in lines if line.startswith("Bazar Sofia"))
    assert "Vence pronto" in sofia and "rosa@sofia.bo" in sofia and "4512398" in sofia


async def test_people_tab_lists_who_uses_the_store_and_pending_invitations(client, world, db_session):
    from src.infrastructure.database.models.user_invitation_model import UserInvitationModel

    db_session.add(UserInvitationModel(
        id=uuid4(), store_id=DUE_ID, email="nuevo@sofia.bo", role="cashier", token_hash="h1",
        expires_at=NOW + timedelta(days=3), invited_by_user_id=UUID(int=7201),
    ))
    db_session.add(UserInvitationModel(
        id=uuid4(), store_id=DUE_ID, email="vencida@sofia.bo", role="cashier", token_hash="h2",
        expires_at=NOW - timedelta(days=1), invited_by_user_id=UUID(int=7201),
    ))
    await db_session.commit()

    body = (await client.get(f"/api/v1/platform/stores/{DUE_ID}/people")).json()
    assert [(p["email"], p["role"]) for p in body["people"]] == [("rosa@sofia.bo", "owner"), ("caja@sofia.bo", "cashier")]
    assert [i["email"] for i in body["invitations"]] == ["nuevo@sofia.bo"]
    assert (await client.get(f"/api/v1/platform/stores/{uuid4()}/people")).status_code == 404


async def test_staff_can_send_the_reset_link_to_someone_of_the_store(client, world, monkeypatch):
    from src.infrastructure.services.rate_limit.in_memory_rate_limiter import password_reset_rate_limiter
    from src.presentation.api.v1 import platform as platform_api

    password_reset_rate_limiter.reset()
    sent: list[str] = []

    async def fake_send(email):
        sent.append(email)

    monkeypatch.setattr(platform_api, "send_password_reset_email", fake_send)
    url = f"/api/v1/platform/stores/{DUE_ID}/people/access-link"

    ok = await client.post(url, json={"email": "Rosa@Sofia.bo", "reason": "Llamó: no puede entrar"})
    assert ok.status_code == 204 and sent == ["rosa@sofia.bo"]
    # Solo a personas de esa tienda.
    other = await client.post(url, json={"email": "staff@platform.dev", "reason": "Prueba"})
    assert other.status_code == 404 and sent == ["rosa@sofia.bo"]
    log = (await client.get("/api/v1/platform/audit", params={"action": "store.access_link_sent"})).json()["items"]
    assert log[0]["after"] == {"email": "rosa@sofia.bo"} and log[0]["reason"] == "Llamó: no puede entrar"
    password_reset_rate_limiter.reset()
