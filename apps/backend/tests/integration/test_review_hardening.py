"""Pendientes de la revisión de carga y seguridad: documentación de la API, sync solo del
catálogo, máximo de cambios por envío y tamaño máximo de las peticiones."""

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from src.application.dto.sync_dto import MAX_PUSH_CHANGES
from src.config.settings import Settings, settings
from src.main import app, docs_urls
from src.presentation.api.v1 import products as products_api
from src.presentation.middleware.body_limit import BodySizeLimitMiddleware

EPOCH = datetime(2020, 1, 1, tzinfo=UTC).isoformat()


async def _product_and_sale(client) -> None:
    product = await client.post("/api/v1/products", json={"name": "Leche", "price": "9.00", "stock": 5})
    assert (await client.post("/api/v1/store-day/open")).status_code == 201
    sale = await client.post("/api/v1/sales", json={"items": [{"product_id": product.json()["id"], "quantity": 1}]})
    assert sale.status_code == 201


# --- Sync solo del catálogo ---------------------------------------------------------------


async def test_pull_with_only_products_skips_sales_and_movements(client):
    await _product_and_sale(client)

    response = await client.post(
        "/api/v1/sync/pull", json={"device_id": "d1", "since": EPOCH, "entities": ["product"]}
    )

    assert response.status_code == 200
    entities = {change["entity"] for change in response.json()["changes"]}
    assert entities == {"product"}


async def test_pull_without_entities_still_sends_everything_for_old_apps(client):
    await _product_and_sale(client)

    response = await client.post("/api/v1/sync/pull", json={"device_id": "d1", "since": EPOCH})

    assert {"product", "sale", "stock_movement"} <= {change["entity"] for change in response.json()["changes"]}


async def test_pull_can_ask_for_any_subset(client):
    await _product_and_sale(client)

    response = await client.post(
        "/api/v1/sync/pull", json={"device_id": "d1", "since": EPOCH, "entities": ["sale", "stock_movement"]}
    )

    assert {change["entity"] for change in response.json()["changes"]} == {"sale", "stock_movement"}


async def test_pull_rejects_an_unknown_entity(client):
    response = await client.post("/api/v1/sync/pull", json={"device_id": "d1", "since": EPOCH, "entities": ["user"]})

    assert response.status_code == 422


# --- Máximo de cambios por envío ----------------------------------------------------------


def _change() -> dict:
    return {
        "client_change_id": str(uuid4()),
        "entity": "sale",
        "operation": "create",
        "entity_id": str(uuid4()),
        "client_created_at": datetime.now(UTC).isoformat(),
        "payload": {},
    }


async def test_push_refuses_more_changes_than_the_maximum(client):
    response = await client.post(
        "/api/v1/sync/push", json={"device_id": "d1", "changes": [_change() for _ in range(MAX_PUSH_CHANGES + 1)]}
    )

    assert response.status_code == 422


def test_the_maximum_leaves_room_for_the_batches_the_apps_send():
    # engine.ts manda de a 200 (SYNC_PUSH_BATCH); las apps viejas, todo junto.
    assert MAX_PUSH_CHANGES >= 200 * 5


# --- Tamaño máximo de las peticiones ------------------------------------------------------


@pytest.fixture
def one_megabyte_limit(monkeypatch):
    monkeypatch.setattr(settings, "MAX_REQUEST_BODY_MB", 1)
    monkeypatch.setattr(settings, "MAX_IMAGE_SIZE_MB", 0)
    assert settings.max_request_body_bytes == 1024 * 1024


async def test_a_body_over_the_limit_is_refused_before_reading_it(client, one_megabyte_limit):
    huge = {"device_id": "d1", "since": EPOCH, "padding": "x" * (1024 * 1024 + 10)}

    response = await client.post("/api/v1/sync/pull", json=huge)

    assert response.status_code == 413
    assert response.json() == {"detail": "El archivo o los datos enviados son demasiado grandes."}


async def test_a_normal_body_is_not_affected(client, one_megabyte_limit):
    response = await client.post("/api/v1/sync/pull", json={"device_id": "d1", "since": EPOCH})

    assert response.status_code == 200


def test_the_limit_always_fits_an_allowed_photo(monkeypatch):
    monkeypatch.setattr(settings, "MAX_REQUEST_BODY_MB", 1)
    monkeypatch.setattr(settings, "MAX_IMAGE_SIZE_MB", 5)
    assert settings.max_request_body_bytes == 6 * 1024 * 1024


async def test_a_chunked_body_without_length_is_cut_when_it_passes_the_limit():
    async def echo(request: Request):
        return JSONResponse({"size": len(await request.body())})

    tiny = BodySizeLimitMiddleware(FastAPI(routes=[Route("/echo", echo, methods=["POST"])]), max_bytes=100)

    async def chunks(total: int):
        for _ in range(total // 10):
            yield b"x" * 10

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=tiny), base_url="http://test") as http:
        small = await http.post("/echo", content=chunks(50))
        big = await http.post("/echo", content=chunks(500))

    assert (small.status_code, small.json()) == (200, {"size": 50})
    assert big.status_code == 413


async def test_the_real_api_also_cuts_a_chunked_json_body(client, one_megabyte_limit):
    async def chunks():
        yield b'{"device_id": "d1", "since": "2020-01-01T00:00:00Z", "padding": "'
        for _ in range(1100):
            yield b"x" * 1024
        yield b'"}'

    response = await client.post("/api/v1/sync/pull", content=chunks(), headers={"content-type": "application/json"})

    assert response.status_code == 413


async def test_a_csv_over_its_maximum_is_refused(client, monkeypatch):
    monkeypatch.setattr(products_api, "MAX_CSV_BYTES", 100)

    response = await client.post(
        "/api/v1/products/import", files={"file": ("productos.csv", b"nombre,precio\n" + b"a,1\n" * 50, "text/csv")}
    )

    assert response.status_code == 413
    assert "no debe superar" in response.json()["detail"]


# --- Documentación de la API --------------------------------------------------------------


def _docs_enabled(environment: str, override: bool | None = None) -> bool:
    return Settings.api_docs_enabled.fget(SimpleNamespace(ENVIRONMENT=environment, API_DOCS_ENABLED=override))


def test_docs_are_off_in_production_and_on_elsewhere():
    assert _docs_enabled("production") is False
    assert _docs_enabled("local") is True
    assert _docs_enabled("staging") is True
    # Se puede forzar en cualquier sentido.
    assert _docs_enabled("production", True) is True
    assert _docs_enabled("local", False) is False


async def test_without_docs_there_is_no_docs_page_nor_schema():
    hidden = FastAPI(**docs_urls(False))

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=hidden), base_url="http://test") as http:
        codes = [(await http.get(path)).status_code for path in ("/docs", "/redoc", "/openapi.json")]

    assert codes == [404, 404, 404]


def test_the_schema_for_the_repo_is_generated_even_with_docs_off():
    # scripts/export_openapi.py llama a app.openapi(): no depende de que /openapi.json responda.
    assert "/api/v1/sync/pull" in app.openapi()["paths"]
