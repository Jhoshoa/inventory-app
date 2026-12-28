"""Fase B2 (docs/mobile/PLAN.md §8): pedir el borrado de la cuenta.

La persona pide (web o app) y tiene 30 días para cancelar; mientras tanto las tiendas donde es
la única dueña quedan en solo lectura. La plataforma exporta y, recién pasados los 30 días y con
el correo escrito, ejecuta: se borran los datos de esas tiendas, la persona sale de las demás y
queda anónima; los cobros y registros de la plataforma se quedan.
"""

import io
import json
import zipfile
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select, update

from src.infrastructure.database.models import (
    AccountDeletionRequestModel,
    MembershipModel,
    PaymentRequestModel,
    PlatformAuditLogModel,
    ProductModel,
    SaleItemModel,
    SaleModel,
    StoreModel,
    StoreRequestModel,
    UserModel,
)
from src.infrastructure.database.models.user_invitation_model import UserInvitationModel
from src.main import app
from src.presentation import dependencies
from tests.people import person

API = "/api/v1"
OWNER_ID = dependencies.DEV_USER_ID
STORE_ID = dependencies.DEV_STORE_ID
OWNER_EMAIL = "dev@local.dev"
STAFF_ID = UUID(int=8200)
STAFF_STORE = UUID(int=8201)
OTHER_STORE = UUID(int=8202)
OTHER_OWNER = UUID(int=8203)


class Mail:
    def __init__(self):
        self.subjects: list[tuple[str, str]] = []

    async def send_account_notice(self, *, to_email, notice) -> None:
        self.subjects.append((to_email, notice.subject))


class Remover:
    def __init__(self, fail: bool = False):
        self.fail = fail
        self.deleted: list[UUID] = []

    async def delete_user(self, user_id: UUID) -> None:
        if self.fail:
            raise RuntimeError("Supabase no responde")
        self.deleted.append(user_id)


@pytest.fixture
def mail():
    sender = Mail()
    app.dependency_overrides[dependencies.get_email_sender] = lambda: sender
    return sender


@pytest.fixture
def real_access(monkeypatch):
    """Como en producción: con DEBUG el contexto no mira la tienda (todo sería "full")."""
    from src.config.settings import settings

    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)


@pytest.fixture
def remover():
    fake = Remover()
    app.dependency_overrides[dependencies.get_auth_account_remover] = lambda: fake
    return fake


def _as_owner():
    async def owner():
        return {"id": OWNER_ID, "email": OWNER_EMAIL, "store_id": STORE_ID}

    app.dependency_overrides[dependencies.get_current_user] = owner


async def _as_staff(session, role: str = "admin"):
    if await session.get(StoreModel, STAFF_STORE) is None:
        session.add(StoreModel(id=STAFF_STORE, name="Tienda del admin", billing_exempt=True))
        await session.flush()
        session.add_all(person(id=STAFF_ID, email="staff-b2@platform.dev", role="owner", store_id=STAFF_STORE))
    await session.execute(update(UserModel).where(UserModel.id == STAFF_ID).values(platform_role=role))
    await session.commit()

    async def staff():
        return {"id": STAFF_ID, "email": "staff-b2@platform.dev", "store_id": STAFF_STORE}

    app.dependency_overrides[dependencies.get_current_user] = staff


async def _other_store(session, *, my_role: str, with_other_owner: bool = True) -> None:
    """Otra tienda de otra dueña, donde la persona de la prueba también trabaja."""
    session.add(StoreModel(id=OTHER_STORE, name="Bodega Centro", billing_exempt=True))
    await session.flush()
    if with_other_owner:
        session.add_all(person(id=OTHER_OWNER, email="otra@b2.dev", role="owner", store_id=OTHER_STORE))
    session.add(MembershipModel(user_id=OWNER_ID, store_id=OTHER_STORE, role=my_role, is_active=True))
    session.add(ProductModel(id=uuid4(), store_id=OTHER_STORE, name="Fideo de Centro", price=4))
    await session.commit()


async def _sell_something(client) -> str:
    product = await client.post(f"{API}/products", json={"name": "Arroz 1 Kg", "price": "9.50", "stock": 10})
    assert product.status_code == 201, product.text
    current = await client.get(f"{API}/store-day/current")
    if current.json()["status"] != "open":
        assert (await client.post(f"{API}/store-day/open")).status_code == 201
    sale = await client.post(
        f"{API}/sales",
        json={"items": [{"product_id": product.json()["id"], "quantity": 2}], "payment_method": "efectivo"},
    )
    assert sale.status_code == 201, sale.text
    return product.json()["id"]


async def _ask(client, **body):
    return await client.post(f"{API}/me/account-deletion", json={"source": "app", "reason": "Cierro el negocio", **body})


async def _make_due(session, request_id: str) -> None:
    await session.execute(
        update(AccountDeletionRequestModel)
        .where(AccountDeletionRequestModel.id == UUID(request_id))
        .values(scheduled_for=datetime.now(UTC) - timedelta(minutes=1))
    )
    await session.commit()


async def _count(session, model, **where) -> int:
    query = select(func.count()).select_from(model)
    for column, value in where.items():
        query = query.where(getattr(model, column) == value)
    return (await session.execute(query)).scalar_one()


async def test_asking_shows_what_is_deleted_marks_only_my_stores_read_only_and_twice_is_one(
    client, db_session, mail, real_access
):
    await _other_store(db_session, my_role="cashier")
    _as_owner()

    before = (await client.get(f"{API}/me/account-deletion")).json()
    assert before["request"] is None
    assert [(s["name"], s["role"], s["deleted"]) for s in before["stores"]] == [
        ("Dev Store", "owner", True),
        ("Bodega Centro", "cashier", False),
    ]

    first = await _ask(client)
    second = await _ask(client, reason="otra vez")
    assert (first.status_code, second.status_code) == (201, 201)
    request = first.json()["request"]
    assert second.json()["request"]["id"] == request["id"]  # un doble toque no crea dos
    assert request["status"] == "pending" and request["source"] == "app"
    asked = datetime.fromisoformat(request["requested_at"])
    assert datetime.fromisoformat(request["scheduled_for"]) - asked == timedelta(days=30)
    assert await _count(db_session, AccountDeletionRequestModel) == 1

    # Solo la tienda de la que es única dueña queda en solo lectura.
    me = (await client.get(f"{API}/auth/me")).json()
    assert (me["access_level"], me["access_reason"]) == ("read_only", "deletion_requested")
    blocked = await client.post(f"{API}/products", json={"name": "Nuevo", "price": "1.00", "stock": 1})
    assert blocked.status_code == 402
    assert "Cancela el pedido" in blocked.json()["detail"]  # no "renueva tu plan"
    other = await db_session.get(StoreModel, OTHER_STORE)
    await db_session.refresh(other)
    assert other.deletion_requested_at is None

    # Le llega el aviso (por si no lo pidió ella), una sola vez.
    assert mail.subjects == [(OWNER_EMAIL, "Pediste borrar tu cuenta")]


async def test_even_with_read_only_mode_off_the_person_can_get_in_to_cancel(client, db_session, mail, monkeypatch):
    """El interruptor del modo consulta apagado deja afuera a una tienda sin acceso completo; un
    pedido de borrado no: hay que poder entrar a cancelarlo."""
    from src.config.settings import settings

    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", False)
    _as_owner()
    await _ask(client)
    me = await client.get(f"{API}/auth/me")
    assert me.status_code == 200 and me.json()["access_level"] == "read_only"
    assert (await client.get(f"{API}/me/memberships")).json()["items"][0]["unavailable_reason"] is None
    blocked = await client.post(f"{API}/products", json={"name": "Nuevo", "price": "1.00", "stock": 1})
    assert blocked.status_code == 402
    assert (await client.delete(f"{API}/me/account-deletion")).status_code == 200


async def test_cancelling_brings_the_store_back(client, db_session, mail, real_access):
    _as_owner()
    await _ask(client)
    cancelled = await client.delete(f"{API}/me/account-deletion")
    assert cancelled.status_code == 200 and cancelled.json()["request"] is None
    assert (await client.get(f"{API}/auth/me")).json()["access_level"] == "full"
    created = await client.post(f"{API}/products", json={"name": "Nuevo", "price": "1.00", "stock": 1})
    assert created.status_code == 201
    assert (await client.delete(f"{API}/me/account-deletion")).status_code == 404
    row = (await db_session.execute(select(AccountDeletionRequestModel))).scalar_one()
    assert row.status == "cancelled" and row.cancelled_at is not None


async def test_platform_staff_cannot_ask_here(client, db_session, mail):
    await _as_staff(db_session)
    response = await _ask(client)
    assert response.status_code == 409
    assert "plataforma" in response.json()["detail"]


async def test_execute_needs_the_30_days_the_export_and_the_email(client, db_session, mail, remover):
    _as_owner()
    await _sell_something(client)
    request_id = (await _ask(client)).json()["request"]["id"]
    await _as_staff(db_session)

    listed = (await client.get(f"{API}/platform/account-deletions")).json()
    assert listed["pending_count"] == 1
    item = listed["items"][0]
    assert (item["user_email"], item["due"], item["exported_at"]) == (OWNER_EMAIL, False, None)
    assert [s["name"] for s in item["stores"] if s["deleted"]] == ["Dev Store"]

    execute = f"{API}/platform/account-deletions/{request_id}/execute"
    early = await client.post(execute, json={"confirm_email": OWNER_EMAIL})
    assert early.status_code == 409 and "Todavía no" in early.json()["detail"]

    await _make_due(db_session, request_id)
    no_export = await client.post(execute, json={"confirm_email": OWNER_EMAIL})
    assert no_export.status_code == 409 and "exportación" in no_export.json()["detail"]

    exported = await client.post(f"{API}/platform/account-deletions/{request_id}/export")
    assert exported.status_code == 200
    assert exported.headers["content-type"] == "application/zip"
    archive = zipfile.ZipFile(io.BytesIO(exported.content))
    assert set(archive.namelist()) == {
        "cuenta.json",
        "dev-store/productos.csv",
        "dev-store/ventas.csv",
        "dev-store/caja.csv",
        "dev-store/stock.csv",
    }
    account = json.loads(archive.read("cuenta.json"))
    assert account["correo"] == OWNER_EMAIL and account["tiendas"][0]["se_borra"] is True
    assert "Arroz 1 Kg" in archive.read("dev-store/productos.csv").decode()
    assert len(archive.read("dev-store/ventas.csv").decode().strip().splitlines()) == 2  # encabezado + 1 venta

    wrong = await client.post(execute, json={"confirm_email": "otra@persona.dev"})
    assert wrong.status_code == 400
    assert remover.deleted == []  # nada se borró todavía
    assert await _count(db_session, ProductModel, store_id=STORE_ID) == 1


async def test_executing_deletes_the_business_keeps_billing_and_leaves_me_anonymous(client, db_session, mail, remover):
    await _other_store(db_session, my_role="cashier")
    _as_owner()
    await _sell_something(client)
    # Un registro que se queda (solicitudes de la cuenta) y una invitación pendiente a mi correo.
    assert (await client.post(f"{API}/billing/requests", json={"kind": "more_branches", "branches_wanted": 1})).status_code == 201
    db_session.add(PaymentRequestModel(id=uuid4(), store_id=STORE_ID, requested_by=OWNER_ID,
                                       requested_by_email=OWNER_EMAIL, status="open"))
    db_session.add(UserInvitationModel(id=uuid4(), store_id=OTHER_STORE, email=OWNER_EMAIL.upper(), role="cashier",
                                       token_hash="x" * 64, expires_at=datetime.now(UTC) + timedelta(days=3),
                                       invited_by_user_id=OTHER_OWNER))
    await db_session.commit()
    request_id = (await _ask(client)).json()["request"]["id"]

    await _as_staff(db_session)
    await _make_due(db_session, request_id)
    assert (await client.post(f"{API}/platform/account-deletions/{request_id}/export")).status_code == 200
    done = await client.post(
        f"{API}/platform/account-deletions/{request_id}/execute", json={"confirm_email": " DEV@local.dev "}
    )
    assert done.status_code == 200, done.text
    body = done.json()
    assert (body["deleted_stores"], body["left_stores"], body["auth_deleted"]) == (1, 1, True)
    assert body["request"]["status"] == "completed"
    assert body["request"]["user_email"] == "d***@local.dev"
    assert remover.deleted == [OWNER_ID]

    db_session.expire_all()
    # El negocio quedó sin datos...
    for model in (ProductModel, SaleModel, MembershipModel):
        assert await _count(db_session, model, store_id=STORE_ID) == 0, model.__tablename__
    assert await _count(db_session, SaleItemModel) == 0
    store = await db_session.get(StoreModel, STORE_ID)
    assert store.name == "Tienda eliminada" and store.deleted_at is not None
    assert (store.billing_exempt, store.access_status, store.phone) == (True, "archived", None)
    # ...pero quedan los registros que la plataforma necesita.
    kept = (await db_session.execute(select(StoreRequestModel))).scalar_one()
    assert kept.store_id == STORE_ID and kept.user_email == "d***@local.dev"
    payment = (await db_session.execute(select(PaymentRequestModel))).scalar_one()
    assert payment.requested_by_email == "d***@local.dev"  # el pedido de pago se queda, sin su correo
    assert await _count(db_session, PlatformAuditLogModel, action="account_deletion.executed") == 1

    # La otra tienda sigue igual; solo salí yo, y la invitación a mi correo ya no está.
    assert await _count(db_session, ProductModel, store_id=OTHER_STORE) == 1
    assert await _count(db_session, MembershipModel, user_id=OWNER_ID) == 0
    assert await _count(db_session, MembershipModel, store_id=OTHER_STORE) == 1
    assert await _count(db_session, UserInvitationModel) == 0

    me = await db_session.get(UserModel, OWNER_ID)
    assert me.email == f"borrado-{OWNER_ID.hex}@deleted.invalid"
    assert (me.full_name, me.is_active, me.password_hash) == ("Usuario eliminado", False, None)
    assert (OWNER_EMAIL, "Tu cuenta fue borrada") in mail.subjects

    again = await client.post(
        f"{API}/platform/account-deletions/{request_id}/execute", json={"confirm_email": OWNER_EMAIL}
    )
    assert again.status_code == 409


async def test_a_store_with_another_owner_is_not_deleted(client, db_session, mail, remover):
    await _other_store(db_session, my_role="owner")
    _as_owner()
    preview = (await client.get(f"{API}/me/account-deletion")).json()["stores"]
    assert {s["name"]: s["deleted"] for s in preview} == {"Dev Store": True, "Bodega Centro": False}
    request_id = (await _ask(client)).json()["request"]["id"]
    other = await db_session.get(StoreModel, OTHER_STORE)
    await db_session.refresh(other)
    assert other.deletion_requested_at is None  # la maneja otra dueña: no se frena

    await _as_staff(db_session)
    await _make_due(db_session, request_id)
    await client.post(f"{API}/platform/account-deletions/{request_id}/export")
    done = await client.post(f"{API}/platform/account-deletions/{request_id}/execute", json={"confirm_email": OWNER_EMAIL})
    assert done.status_code == 200, done.text
    db_session.expire_all()
    other = await db_session.get(StoreModel, OTHER_STORE)
    assert other.deleted_at is None and other.name == "Bodega Centro"
    assert await _count(db_session, ProductModel, store_id=OTHER_STORE) == 1
    assert await _count(db_session, MembershipModel, store_id=OTHER_STORE) == 1  # queda la otra dueña


async def test_an_owner_who_joins_in_the_30_days_saves_the_store(client, db_session, mail, remover):
    _as_owner()
    request_id = (await _ask(client)).json()["request"]["id"]
    db_session.add_all(person(id=OTHER_OWNER, email="socia@b2.dev", role="owner", store_id=STORE_ID))
    await db_session.commit()

    await _as_staff(db_session)
    await _make_due(db_session, request_id)
    await client.post(f"{API}/platform/account-deletions/{request_id}/export")
    done = await client.post(f"{API}/platform/account-deletions/{request_id}/execute", json={"confirm_email": OWNER_EMAIL})
    assert done.status_code == 200 and done.json()["deleted_stores"] == 0
    db_session.expire_all()
    store = await db_session.get(StoreModel, STORE_ID)
    assert (store.deleted_at, store.deletion_requested_at, store.name) == (None, None, "Dev Store")


async def test_if_the_login_provider_fails_the_data_stays_deleted_and_it_can_be_retried(client, db_session, mail):
    failing = Remover(fail=True)
    app.dependency_overrides[dependencies.get_auth_account_remover] = lambda: failing
    _as_owner()
    request_id = (await _ask(client)).json()["request"]["id"]
    await _as_staff(db_session)
    await _make_due(db_session, request_id)
    await client.post(f"{API}/platform/account-deletions/{request_id}/export")
    done = await client.post(f"{API}/platform/account-deletions/{request_id}/execute", json={"confirm_email": OWNER_EMAIL})
    assert done.status_code == 200 and done.json()["auth_deleted"] is False
    assert done.json()["request"]["status"] == "completed"

    retry = f"{API}/platform/account-deletions/{request_id}/retry-auth"
    assert (await client.post(retry)).status_code == 409
    failing.fail = False
    ok = await client.post(retry)
    assert ok.status_code == 200 and ok.json()["auth_deleted_at"] is not None
    assert failing.deleted == [OWNER_ID]


async def test_only_the_admin_role_exports_rejects_or_executes(client, db_session, mail, remover):
    _as_owner()
    request_id = (await _ask(client)).json()["request"]["id"]
    await _as_staff(db_session, role="support")
    assert (await client.get(f"{API}/platform/account-deletions")).status_code == 200
    base = f"{API}/platform/account-deletions/{request_id}"
    assert (await client.post(f"{base}/export")).status_code == 403
    assert (await client.post(f"{base}/reject", json={"note": "No"})).status_code == 403
    assert (await client.post(f"{base}/execute", json={"confirm_email": OWNER_EMAIL})).status_code == 403


async def test_a_rejection_reopens_the_store_and_the_person_sees_why(client, db_session, mail, remover, real_access):
    _as_owner()
    request_id = (await _ask(client)).json()["request"]["id"]
    await _as_staff(db_session)
    rejected = await client.post(
        f"{API}/platform/account-deletions/{request_id}/reject", json={"note": "Tiene un cobro en revisión"}
    )
    assert rejected.status_code == 200 and rejected.json()["status"] == "rejected"
    assert (OWNER_EMAIL, "Respuesta a tu pedido de borrado") in mail.subjects

    _as_owner()
    mine = (await client.get(f"{API}/me/account-deletion")).json()
    assert mine["request"] is None
    assert mine["last"]["decision_note"] == "Tiene un cobro en revisión"
    assert (await client.get(f"{API}/auth/me")).json()["access_level"] == "full"
    # Puede volver a pedirlo.
    assert (await _ask(client)).json()["request"]["status"] == "pending"
