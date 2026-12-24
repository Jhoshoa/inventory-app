"""Fase 4d: sin Multi-sucursal (quitada, vencida o el global apagado), las sucursales que no
son la Principal quedan en solo lectura (plan de sucursales §6.10, D-B9).

No abren caja, no venden en línea, no reciben stock ni ajustes. Sí cierran la caja que
quedó abierta, reciben o cancelan lo que viene en camino, aceptan las ventas sin conexión
ya hechas y se ven en los reportes. La Principal nunca cambia.
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models import StoreFeatureModel
from tests.integration.test_branch_operations_3a import _at, _open_day, _product, _seen_stock, _sell
from tests.integration.test_memberships import STORE_ID, _other_branch, _primary
from tests.integration.test_stock_transfers_4a import _draft, _grant, _line, _step

API = "/api/v1"


@pytest.fixture(params=["legacy", "branch"], autouse=True)
def stock_source(request, monkeypatch):
    monkeypatch.setattr(settings, "STOCK_READ_SOURCE", request.param)
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)
    return request.param


async def _expire(session) -> None:
    feature = await session.scalar(select(StoreFeatureModel).where(StoreFeatureModel.store_id == STORE_ID))
    feature.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    await session.commit()


async def _working_centro(client, session):
    """Centro con stock, caja abierta y algo en camino, mientras la función está activa."""
    await _grant(session)
    centro = await _other_branch(session)
    product = await _product(client, stock=10)
    adjusted = await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 6}, headers=_at(centro))
    assert adjusted.status_code == 200, adjusted.text
    await _open_day(client, centro)
    draft = await _draft(client, centro, [_line(product, 2)])
    await _step(client, draft["id"], "send")
    return centro, product, draft


async def test_after_it_expires_an_extra_branch_cannot_write(client, db_session):
    centro, product, _ = await _working_centro(client, db_session)
    await _expire(db_session)

    refused = [
        await _sell(client, product["id"], 1, centro),
        await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 1}, headers=_at(centro)),
        await client.post(
            f"{API}/cash-movements", json={"movement_type": "cash_in", "amount": "5.00"}, headers=_at(centro)
        ),
        await client.post(f"{API}/products", json={"name": "Nuevo", "price": "1.00", "stock": 3}, headers=_at(centro)),
    ]
    for response in refused:
        assert response.status_code == 403, response.text
        assert response.json()["error"] == "branch_read_only"
        assert "solo lectura" in response.json()["detail"]
    assert await _seen_stock(client, product["id"], centro) == 6

    # Un producto sin stock sí se crea (es del negocio, no de la sucursal).
    assert (await client.post(f"{API}/products", json={"name": "Nuevo", "price": "1.00", "stock": 0}, headers=_at(centro))).status_code == 201


async def test_it_can_still_close_the_day_and_not_open_another(client, db_session):
    centro, _, _ = await _working_centro(client, db_session)
    await _expire(db_session)

    closed = await client.post(f"{API}/store-day/close", json={"counted_cash_amount": "0.00"}, headers=_at(centro))
    assert closed.status_code in (200, 201), closed.text
    opened = await client.post(f"{API}/store-day/open", headers=_at(centro))
    assert opened.status_code == 403
    assert (await client.post(f"{API}/store-day/reopen", headers=_at(centro))).status_code == 403


async def test_what_is_on_the_way_still_arrives_and_reads_work(client, db_session):
    centro, product, draft = await _working_centro(client, db_session)
    await _expire(db_session)

    assert (await _step(client, draft["id"], "receive", branch=centro)).status_code == 200
    assert await _seen_stock(client, product["id"], centro) == 8
    assert (await client.get(f"{API}/reports/sales", headers=_at(centro))).status_code == 200
    summary = (await client.get(f"{API}/stock-transfers/summary", headers=_at(centro))).json()
    assert summary["branch_read_only"] is True
    assert (await client.get(f"{API}/stock-transfers/summary")).json()["branch_read_only"] is False


async def test_an_offline_sale_already_made_is_never_lost(client, db_session):
    centro, product, _ = await _working_centro(client, db_session)
    await _expire(db_session)

    change = {
        "client_change_id": f"sale-{uuid4()}",
        "entity": "sale",
        "operation": "create",
        "entity_id": str(uuid4()),
        "client_created_at": (datetime.now(UTC) - timedelta(hours=1)).isoformat(),
        "payload": {"payment_method": "efectivo", "items": [{"product_id": product["id"], "quantity": 1}]},
    }
    pushed = await client.post(f"{API}/sync/push", json={"device_id": "device-4d", "changes": [change]}, headers=_at(centro))

    assert pushed.json()["results"][0]["status"] == "accepted", pushed.text
    assert await _seen_stock(client, product["id"], centro) == 5


async def test_the_principal_never_turns_read_only(client, db_session):
    await _grant(db_session)
    principal = await _primary(db_session)
    await _other_branch(db_session)
    product = await _product(client, stock=4)
    await _expire(db_session)

    await _open_day(client, principal)
    assert (await _sell(client, product["id"], 1, principal)).status_code == 201
    assert (await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 2})).status_code == 200


async def test_turning_it_on_again_lets_the_branch_work(client, db_session):
    centro, product, _ = await _working_centro(client, db_session)
    await _expire(db_session)
    assert (await _sell(client, product["id"], 1, centro)).status_code == 403

    feature = await db_session.scalar(select(StoreFeatureModel).where(StoreFeatureModel.store_id == STORE_ID))
    feature.expires_at = None
    await db_session.commit()

    assert (await _sell(client, product["id"], 1, centro)).status_code == 201


async def test_the_global_switch_off_also_makes_extra_branches_read_only(client, db_session, monkeypatch):
    centro, product, _ = await _working_centro(client, db_session)
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", False)

    assert (await _sell(client, product["id"], 1, centro)).status_code == 403
