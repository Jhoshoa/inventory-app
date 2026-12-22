"""Ventas sin conexion de una tienda en consulta (docs/suscripcion/PLAN.md §7-8).

Nunca se pierde una venta: lo hecho antes del corte entra normal; las ventas
posteriores quedan guardadas en el servidor sin aplicar y se aplican, en orden,
cuando la tienda vuelve a tener acceso completo y hay jornada abierta.
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models import (
    HeldSyncChangeModel,
    SaleModel,
    StoreBusinessDayModel,
    StoreModel,
    SyncChangeModel,
)
from src.presentation import dependencies

NOW = datetime.now(UTC)


@pytest.fixture(autouse=True)
def read_only_mode(client, monkeypatch):
    # Depende de `client`, que enciende DEBUG al crearse: asi esto corre despues.
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)
    # El cliente de tests corre en DEBUG, que salta el chequeo de la tienda.
    monkeypatch.setattr(settings, "DEBUG", False)


async def _store(db_session) -> StoreModel:
    return await db_session.get(StoreModel, dependencies.DEV_STORE_ID)


async def _cut_off(db_session, *, at: datetime) -> None:
    """La prueba vence en `at`: desde ahi la tienda queda en consulta."""
    store = await _store(db_session)
    store.subscription_status = "trial"
    store.trial_expires_at = at
    await db_session.commit()


async def _reactivate(db_session) -> None:
    store = await _store(db_session)
    store.subscription_status = "active"
    store.trial_expires_at = None
    store.access_status = "active"
    store.is_active = True
    store.suspended_at = None
    store.read_only_since = None
    await db_session.commit()


async def _product(client, stock: int = 10) -> str:
    response = await client.post("/api/v1/products", json={"name": f"P-{uuid4().hex[:6]}", "price": "5.00", "stock": stock})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _sale(change_id: str, product_id: str, *, made_at: datetime, quantity: int = 1, sale_id: str | None = None):
    return {
        "client_change_id": change_id,
        "entity": "sale",
        "operation": "create",
        "entity_id": sale_id or str(uuid4()),
        "client_created_at": made_at.isoformat(),
        "payload": {"payment_method": "efectivo", "items": [{"product_id": product_id, "quantity": quantity}]},
    }


async def _push(client, *changes, device: str = "cel-1"):
    response = await client.post("/api/v1/sync/push", json={"device_id": device, "changes": list(changes)})
    assert response.status_code == 200, response.text
    return [result["status"] for result in response.json()["results"]], response.json()["results"]


async def _stock(client, product_id: str) -> int:
    return (await client.get(f"/api/v1/products/{product_id}")).json()["stock"]


async def _held_rows(db_session) -> list[HeldSyncChangeModel]:
    db_session.expire_all()
    result = await db_session.execute(select(HeldSyncChangeModel).order_by(HeldSyncChangeModel.client_created_at))
    return list(result.scalars())


async def _open_day(client):
    response = await client.post("/api/v1/store-day/open")
    assert response.status_code == 201, response.text


async def test_sale_made_before_the_cutoff_is_accepted_normally(client, db_session):
    product_id = await _product(client)
    await _open_day(client)
    await _cut_off(db_session, at=NOW - timedelta(hours=1))

    statuses, _ = await _push(client, _sale("s-before", product_id, made_at=NOW - timedelta(hours=2)))

    assert statuses == ["accepted"]
    assert await _held_rows(db_session) == []


async def test_clock_tolerance_accepts_a_sale_a_few_minutes_after_the_cutoff(client, db_session):
    product_id = await _product(client)
    await _open_day(client)
    cutoff = NOW - timedelta(hours=1)
    await _cut_off(db_session, at=cutoff)

    statuses, _ = await _push(client, _sale("s-tolerance", product_id, made_at=cutoff + timedelta(minutes=10)))

    assert statuses == ["accepted"]


async def test_sale_after_the_cutoff_is_held_without_touching_stock(client, db_session):
    product_id = await _product(client, stock=10)
    await _open_day(client)
    await _cut_off(db_session, at=NOW - timedelta(hours=2))
    sale = _sale("s-after", product_id, made_at=NOW - timedelta(minutes=30), quantity=3)

    statuses, results = await _push(client, sale)

    assert statuses == ["held"]
    assert results[0]["error"] is None
    assert await _stock(client, product_id) == 10
    rows = await _held_rows(db_session)
    assert len(rows) == 1
    assert rows[0].status == "held"
    assert rows[0].payload["items"][0]["quantity"] == 3
    assert rows[0].user_id == dependencies.DEV_USER_ID
    assert (await db_session.execute(select(SaleModel))).scalars().all() == []


async def test_resending_a_held_sale_keeps_a_single_copy(client, db_session):
    product_id = await _product(client)
    await _cut_off(db_session, at=NOW - timedelta(hours=2))
    sale = _sale("s-again", product_id, made_at=NOW)

    first, _ = await _push(client, sale)
    second, _ = await _push(client, sale)

    assert first == second == ["held"]
    assert len(await _held_rows(db_session)) == 1


async def test_backdated_sales_are_held_once_the_window_closes(client, db_session):
    """La fecha la pone el celular: pasados 7 dias del corte todo va a espera."""
    product_id = await _product(client)
    await _open_day(client)
    cutoff = NOW - timedelta(days=8)
    await _cut_off(db_session, at=cutoff)

    statuses, _ = await _push(client, _sale("s-backdated", product_id, made_at=cutoff - timedelta(hours=1)))

    assert statuses == ["held"]


async def test_catalog_changes_after_the_cutoff_are_rejected_but_not_recorded(client, db_session):
    await _cut_off(db_session, at=NOW - timedelta(hours=2))
    change = {
        "client_change_id": "p-after",
        "entity": "product",
        "operation": "upsert",
        "entity_id": str(uuid4()),
        "client_created_at": NOW.isoformat(),
        "payload": {"name": "Nuevo", "price": "3.00", "stock": 1},
    }

    statuses, results = await _push(client, change)

    assert statuses == ["rejected"]
    assert results[0]["error"]["code"] == "subscription_read_only"
    assert await _held_rows(db_session) == []
    # Sin registro: al renovar, el mismo cambio entra normal.
    await _reactivate(db_session)
    statuses, _ = await _push(client, change)
    assert statuses == ["accepted"]


async def test_after_paying_held_sales_are_applied_in_order_before_new_ones(client, db_session):
    product_id = await _product(client, stock=10)
    await _open_day(client)
    await _cut_off(db_session, at=NOW - timedelta(hours=3))
    late = _sale("s-late", product_id, made_at=NOW - timedelta(minutes=10), quantity=1)
    early = _sale("s-early", product_id, made_at=NOW - timedelta(hours=1), quantity=2)
    assert (await _push(client, late, early))[0] == ["held", "held"]

    await _reactivate(db_session)
    statuses, _ = await _push(client, _sale("s-new", product_id, made_at=NOW, quantity=4))

    assert statuses == ["accepted"]
    assert await _stock(client, product_id) == 3
    rows = await _held_rows(db_session)
    assert [row.client_change_id for row in rows] == ["s-early", "s-late"]
    assert [row.status for row in rows] == ["applied", "applied"]
    sales = (await db_session.execute(select(SaleModel).order_by(SaleModel.created_at))).scalars().all()
    assert len(sales) == 3


async def test_a_held_sale_resent_after_it_was_applied_is_a_duplicate(client, db_session):
    product_id = await _product(client)
    await _open_day(client)
    await _cut_off(db_session, at=NOW - timedelta(hours=3))
    sale = _sale("s-resend", product_id, made_at=NOW)
    await _push(client, sale)
    await _reactivate(db_session)

    statuses, results = await _push(client, sale)

    # El envio aplica primero las ventas en espera; esta ya quedo registrada.
    assert statuses == ["duplicate"]
    assert results[0]["error"] is None


async def test_without_an_open_day_held_sales_wait_until_the_owner_opens_it(client, db_session):
    product_id = await _product(client, stock=10)
    await _cut_off(db_session, at=NOW - timedelta(hours=3))
    sale = _sale("s-closed", product_id, made_at=NOW, quantity=2)
    await _push(client, sale)
    await _reactivate(db_session)

    statuses, _ = await _push(client, sale)
    assert statuses == ["held"]
    assert await _stock(client, product_id) == 10

    await _open_day(client)

    rows = await _held_rows(db_session)
    assert [row.status for row in rows] == ["applied"]
    assert await _stock(client, product_id) == 8
    sale_model = (await db_session.execute(select(SaleModel))).scalar_one()
    day = (await db_session.execute(select(StoreBusinessDayModel))).scalar_one()
    assert sale_model.business_day_id == day.id


async def test_a_held_sale_that_no_longer_fits_becomes_a_conflict_not_lost(client, db_session):
    product_id = await _product(client, stock=1)
    await _open_day(client)
    await _cut_off(db_session, at=NOW - timedelta(hours=3))
    sale = _sale("s-too-many", product_id, made_at=NOW, quantity=5)
    await _push(client, sale)
    await _reactivate(db_session)

    await _push(client, _sale("s-other", product_id, made_at=NOW, quantity=1))
    resent, results = await _push(client, sale)

    rows = await _held_rows(db_session)
    assert rows[0].status == "conflict"
    assert rows[0].error_detail
    # Reenviarla la vuelve a intentar (sigue sin stock): queda para revisar.
    assert resent == ["conflict"]
    assert results[0]["error"]["code"] == "conflict"
    log = (
        await db_session.execute(select(SyncChangeModel).where(SyncChangeModel.client_change_id == "s-too-many"))
    ).scalar_one()
    assert log.status == "conflict"


async def test_archived_store_can_still_send_its_sales_to_be_held(client, db_session):
    product_id = await _product(client)
    store = await _store(db_session)
    store.access_status = "archived"
    store.is_active = False
    store.subscription_status = "expired"
    store.suspended_at = NOW - timedelta(days=60)
    store.archived_at = NOW - timedelta(days=30)
    await db_session.commit()

    statuses, _ = await _push(client, _sale("s-archived", product_id, made_at=NOW))

    assert statuses == ["held"]


async def test_full_store_sync_is_unchanged(client, db_session):
    product_id = await _product(client, stock=4)
    await _open_day(client)

    statuses, _ = await _push(client, _sale("s-full", product_id, made_at=NOW - timedelta(days=30)))

    assert statuses == ["accepted"]
    assert await _stock(client, product_id) == 3
    assert await _held_rows(db_session) == []


async def test_a_conflicted_sale_resent_after_a_new_cutoff_is_held_again(client, db_session):
    product_id = await _product(client, stock=1)
    await _open_day(client)
    await _cut_off(db_session, at=NOW - timedelta(hours=3))
    sale = _sale("s-twice", product_id, made_at=NOW, quantity=5)
    await _push(client, sale)
    await _reactivate(db_session)
    await _push(client, _sale("s-other-2", product_id, made_at=NOW, quantity=1))
    assert (await _held_rows(db_session))[0].status == "conflict"

    await _cut_off(db_session, at=NOW - timedelta(hours=1))
    statuses, _ = await _push(client, sale)

    assert statuses == ["held"]
    rows = await _held_rows(db_session)
    assert len(rows) == 1
    assert rows[0].status == "held"
    assert rows[0].resolved_at is None
