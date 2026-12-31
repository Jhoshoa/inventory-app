"""Registro de plataforma (PLAN.md §6.8): cada accion deja una fila con
antes/despues, motivo, IP y equipo; un pago repetido no duplica la fila."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select

from src.infrastructure.database.models import PlatformAuditLogModel, StoreModel, UserModel
from src.main import app
from src.presentation import dependencies
from tests.people import person

STAFF_ID = UUID(int=901)
STORE = dependencies.DEV_STORE_ID
HEADERS = {"user-agent": "PruebaNavegador/1.0", "x-forwarded-for": "1.1.1.1, 200.87.1.2"}
# Lo primero lo escribe el cliente (puede inventarlo); lo último lo agregó Traefik.


async def _as(db_session, role: str | None):
    db_session.add_all(
        person(
            id=STAFF_ID,
            email="cobros@platform.dev",
            role="owner",
            store_id=STORE,
            is_active=True,
            platform_role=role,
        )
    )
    await db_session.commit()

    async def override_current_user():
        return {"id": STAFF_ID, "email": "cobros@platform.dev", "store_id": STORE}

    app.dependency_overrides[dependencies.get_current_user] = override_current_user


async def _rows(db_session):
    result = await db_session.execute(select(PlatformAuditLogModel).order_by(PlatformAuditLogModel.created_at))
    return list(result.scalars())


async def test_recording_a_payment_leaves_one_row_even_if_repeated(client, db_session):
    await _as(db_session, "admin")
    body = {"reference": "QR-88213", "amount": "70.00", "months": 1}

    first = await client.post(f"/api/v1/platform/stores/{STORE}/payments", json=body, headers=HEADERS)
    again = await client.post(f"/api/v1/platform/stores/{STORE}/payments", json=body, headers=HEADERS)

    assert first.status_code == again.status_code == 200
    assert again.json()["already_applied"] is True
    rows = await _rows(db_session)
    assert len(rows) == 1
    row = rows[0]
    assert row.action == "payment.recorded"
    assert row.store_id == STORE
    assert row.actor_id == STAFF_ID
    assert row.actor_email == "cobros@platform.dev"
    assert row.after["reference"] == "QR-88213"
    assert row.after["amount"] == "70.00"
    assert row.after["subscription_status"] == "active"
    assert row.before["subscription_status"] == "trial"
    assert row.ip == "200.87.1.2"
    assert row.user_agent == "PruebaNavegador/1.0"


async def test_extending_grace_keeps_the_reason_and_the_dates(client, db_session):
    store = await db_session.get(StoreModel, STORE)
    store.subscription_status = "past_due"
    store.grace_period_started_at = datetime.now(UTC) - timedelta(days=6)
    store.grace_ends_at = datetime.now(UTC) + timedelta(days=1)
    await db_session.commit()
    await _as(db_session, "admin")

    response = await client.post(
        f"/api/v1/platform/stores/{STORE}/grace", json={"days": 3, "reason": "Acuerdo con el cliente"}
    )

    assert response.status_code == 200
    [row] = await _rows(db_session)
    assert row.action == "grace.extended"
    assert row.reason == "Acuerdo con el cliente"
    assert row.after["days"] == 3
    assert row.before["grace_ends_at"] != row.after["grace_ends_at"]


async def test_billing_update_only_logs_what_changed(client, db_session):
    await _as(db_session, "admin")

    response = await client.patch(
        f"/api/v1/platform/stores/{STORE}/billing",
        json={"billing_nit": "4512398", "reason": "Datos de factura"},
    )

    assert response.status_code == 200
    [row] = await _rows(db_session)
    assert row.action == "billing.updated"
    assert row.before == {"billing_nit": None}
    assert row.after == {"billing_nit": "4512398"}
    assert row.reason == "Datos de factura"


async def test_a_failed_action_leaves_no_row(client, db_session):
    await _as(db_session, "admin")

    response = await client.post(
        f"/api/v1/platform/stores/{UUID(int=12345)}/payments",
        json={"reference": "QR-1", "amount": "70.00", "months": 1},
    )

    assert response.status_code == 404
    assert await _rows(db_session) == []


async def test_support_reads_the_log_and_filters_by_store(client, db_session):
    await _as(db_session, "admin")
    await client.post(
        f"/api/v1/platform/stores/{STORE}/payments", json={"reference": "QR-2", "amount": "70.00", "months": 1}
    )
    user = await db_session.get(UserModel, STAFF_ID)
    user.platform_role = "support"
    await db_session.commit()

    response = await client.get("/api/v1/platform/audit", params={"store_id": str(STORE)})
    other = await client.get("/api/v1/platform/audit", params={"store_id": str(UUID(int=4))})

    assert response.status_code == 200
    [item] = response.json()["items"]
    assert item["action"] == "payment.recorded"
    assert item["actor_email"] == "cobros@platform.dev"
    # IP y equipo del personal solo los ve admin.
    assert item.get("ip") is None and item.get("user_agent") is None
    assert other.json()["items"] == []


async def test_store_owner_cannot_read_the_platform_log(client):
    assert (await client.get("/api/v1/platform/audit")).status_code == 403
