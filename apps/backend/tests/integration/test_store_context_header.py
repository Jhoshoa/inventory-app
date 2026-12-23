"""Cabecera X-Store-Id (Fase 0 de sucursales): opcional, y si viene debe ser el negocio propio."""

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import func, select

from src.infrastructure.database.models.sale_model import SaleModel
from src.presentation import dependencies


async def test_requests_without_header_work_as_before(client):
    response = await client.get("/api/v1/products")
    assert response.status_code == 200


async def test_header_with_the_own_store_works(client):
    response = await client.get("/api/v1/products", headers={"X-Store-Id": str(dependencies.DEV_STORE_ID)})
    assert response.status_code == 200


async def test_header_with_another_store_is_rejected(client):
    for value in (str(uuid4()), "no-es-un-id"):
        response = await client.get("/api/v1/products", headers={"X-Store-Id": value})
        assert response.status_code == 409, value
        body = response.json()
        assert body["code"] == "store_context_mismatch"
        assert body["detail"] == "Esto es de otro negocio. Vuelve a cargar la página."


async def test_offline_sale_from_another_store_is_not_applied(client, db_session):
    product = (await client.post("/api/v1/products", json={"name": "Pan", "price": "1.00", "stock": 5})).json()
    assert (await client.post("/api/v1/store-day/open")).status_code == 201
    sale_id = str(uuid4())
    now = datetime.now(UTC).isoformat()
    body = {
        "device_id": "device-a",
        "changes": [{
            "client_change_id": sale_id, "entity": "sale", "operation": "create", "entity_id": sale_id,
            "client_created_at": now,
            "payload": {"payment_method": "efectivo", "created_at": now,
                        "items": [{"product_id": product["id"], "quantity": 2}]},
        }],
    }

    rejected = await client.post("/api/v1/sync/push", json=body, headers={"X-Store-Id": str(uuid4())})
    assert rejected.status_code == 409
    count = await db_session.scalar(select(func.count()).select_from(SaleModel))
    assert count == 0
    assert (await client.get(f"/api/v1/products/{product['id']}")).json()["stock"] == 5

    # La misma venta, enviada desde su negocio, entra una sola vez.
    accepted = await client.post("/api/v1/sync/push", json=body,
                                 headers={"X-Store-Id": str(dependencies.DEV_STORE_ID)})
    assert accepted.status_code == 200
    assert accepted.json()["results"][0]["status"] == "accepted"
    assert (await client.get(f"/api/v1/products/{product['id']}")).json()["stock"] == 3
