"""El dueno nunca ve motivos libres ni correos del personal en su historial
(PLAN.md §7; se filtraba antes de la Fase A0)."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.infrastructure.database.models import StoreModel
from src.infrastructure.database.repositories.billing_audit_log_repository import BillingAuditLogRepository
from src.main import app
from src.presentation import dependencies
from tests.people import person

STORE = dependencies.DEV_STORE_ID
ADMIN_ID = UUID(int=321)
SECRET_NOTE = "cliente moroso, cobrar con cuidado"
ADMIN_EMAIL = "admin-interno@platform.dev"


async def _admin_does_things(client, db_session):
    store = await db_session.get(StoreModel, STORE)
    store.subscription_status = "past_due"
    store.grace_period_started_at = datetime.now(UTC) - timedelta(days=6)
    store.grace_ends_at = datetime.now(UTC) + timedelta(days=1)
    db_session.add_all(
        person(id=ADMIN_ID, email=ADMIN_EMAIL, role="owner", store_id=STORE, is_active=True, platform_role="admin")
    )
    await db_session.commit()

    previous = app.dependency_overrides[dependencies.get_current_user]

    async def as_admin():
        return {"id": ADMIN_ID, "email": ADMIN_EMAIL, "store_id": STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_admin
    assert (
        await client.post(f"/api/v1/platform/stores/{STORE}/grace", json={"days": 3, "reason": SECRET_NOTE})
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/platform/stores/{STORE}/payments",
            json={"reference": "QR-77", "amount": "210.00", "months": 3},
        )
    ).status_code == 200
    assert (
        await client.patch(
            f"/api/v1/platform/stores/{STORE}/billing", json={"billing_nit": "123", "reason": SECRET_NOTE}
        )
    ).status_code == 200
    app.dependency_overrides[dependencies.get_current_user] = previous


async def test_owner_history_has_fixed_kinds_and_no_internal_text(client, db_session):
    await BillingAuditLogRepository(db_session).save(
        BillingAuditLogEntry.create(
            store_id=STORE, reason="payment_requested", changed_by=dependencies.DEV_USER_ID,
            changed_by_email="dev@local.dev",
        )
    )
    await db_session.commit()
    await _admin_does_things(client, db_session)

    response = await client.get("/api/v1/billing/history")

    assert response.status_code == 200
    raw = response.text
    assert SECRET_NOTE not in raw
    assert ADMIN_EMAIL not in raw
    # El monto exacto ("210.00"): "210" solo aparece tambien en horas como 21:01.
    assert "QR-77" not in raw
    assert "210.00" not in raw
    items = response.json()["items"]
    assert [i["kind"] for i in items] == ["plan_updated", "payment_recorded", "grace_extended", "payment_requested"]
    assert [i["actor"] for i in items] == ["team", "team", "team", "store"]
    assert set(items[0]) == {"id", "kind", "actor", "created_at", "details"}
    assert items[1]["details"]["months"] == 3
    assert "next_billing_date" in items[1]["details"]
    assert "grace_ends_at" in items[2]["details"]


async def test_system_events_are_signed_by_the_system(client, db_session):
    await BillingAuditLogRepository(db_session).save(
        BillingAuditLogEntry.create(store_id=STORE, reason="trial_expired")
    )
    await db_session.commit()

    [item] = (await client.get("/api/v1/billing/history")).json()["items"]

    assert item["kind"] == "trial_ended"
    assert item["actor"] == "system"


async def test_legacy_free_text_rows_never_leak(client, db_session):
    # Filas viejas de produccion con el motivo libre del admin.
    await BillingAuditLogRepository(db_session).save(
        BillingAuditLogEntry.create(
            store_id=STORE,
            reason="activado a mano, es mi tienda",
            changed_by=dependencies.DEV_USER_ID,
            changed_by_email="dueno-plataforma@x.com",
            new_values={"subscription_status": "active", "next_billing_date": "2099-12-31T00:00:00+00:00"},
        )
    )
    await db_session.commit()

    response = await client.get("/api/v1/billing/history")

    assert "activado a mano" not in response.text
    assert "dueno-plataforma@x.com" not in response.text
    [item] = response.json()["items"]
    assert item["kind"] == "plan_updated"
    assert item["details"] == {"next_billing_date": "2099-12-31T00:00:00+00:00"}
