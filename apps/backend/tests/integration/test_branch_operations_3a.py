"""Fase 3a: lo que pasa en un local es de su sucursal (plan de sucursales §6.5–§6.7).

Todavía no se pueden crear sucursales desde la app (Fase 3b); aquí se crea una segunda a
mano y se trabaja en ella con `X-Branch-Id`, como lo hará la web.

- El stock de otra sucursal vive solo en `product_stock`: venderla, ajustarla o crear un
  producto ahí nunca toca `products.stock` (= la Principal), en `legacy` y en `branch`.
- Cada sucursal abre y cierra su caja; ventas, caja, movimientos, lotes y lugares que se
  leen son los de la sucursal de la petición.
- Anular una venta devuelve el stock a **su** sucursal, aunque se anule desde otra.
- Sin sucursal en la petición (catálogo público), la Principal.
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models.product_batch_model import BatchConsumptionModel, ProductBatchModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.product_stock_model import ProductStockModel
from src.infrastructure.database.models.sale_model import SaleModel
from src.infrastructure.database.models.stock_movement_model import StockMovementModel
from src.infrastructure.database.models.store_business_day_model import StoreBusinessDayModel
from tests.integration.test_memberships import STORE_ID, _other_branch, _primary

API = "/api/v1"


@pytest.fixture(autouse=True)
async def multi_branch_on(db_session, monkeypatch):
    """Fase 4d: una sucursal que no es la Principal trabaja solo con Multi-sucursal activa
    (sin ella queda en solo lectura, como en producción: no se crean sucursales sin la
    función). Estas pruebas son de la sucursal trabajando: la función está prendida."""
    from src.infrastructure.database.models import StoreFeatureModel
    from tests.integration.test_memberships import STORE_ID

    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)
    db_session.add(StoreFeatureModel(store_id=STORE_ID, feature="multi_branch", enabled=True, limit_value=3))
    await db_session.commit()


@pytest.fixture(params=["legacy", "branch"], autouse=True)
def stock_source(request, monkeypatch):
    monkeypatch.setattr(settings, "STOCK_READ_SOURCE", request.param)
    return request.param


def _at(branch: UUID | None) -> dict:
    return {"X-Branch-Id": str(branch)} if branch else {}


async def _product(client, *, stock: int = 0, branch: UUID | None = None, **extra) -> dict:
    response = await client.post(
        f"{API}/products",
        json={"name": f"Leche {uuid4().hex[:5]}", "price": "5.00", "stock": stock, **extra},
        headers=_at(branch),
    )
    assert response.status_code == 201, response.text
    return response.json()


async def _open_day(client, branch: UUID | None = None) -> None:
    current = await client.get(f"{API}/store-day/current", headers=_at(branch))
    if current.json()["status"] != "open":
        response = await client.post(f"{API}/store-day/open", headers=_at(branch))
        assert response.status_code == 201, response.text


async def _sell(client, product_id: str, quantity: int, branch: UUID | None = None):
    return await client.post(
        f"{API}/sales",
        json={"items": [{"product_id": product_id, "quantity": quantity}], "payment_method": "efectivo"},
        headers=_at(branch),
    )


async def _seen_stock(client, product_id: str, branch: UUID | None = None) -> int:
    response = await client.get(f"{API}/products/{product_id}", headers=_at(branch))
    assert response.status_code == 200, response.text
    return response.json()["stock"]


async def _legacy_stock(session, product_id: str) -> int:
    session.expire_all()
    return (await session.get(ProductModel, UUID(product_id))).stock


async def _row(session, product_id: str, branch: UUID) -> ProductStockModel | None:
    session.expire_all()
    return await session.get(ProductStockModel, (UUID(product_id), branch))


# --- Stock ---------------------------------------------------------------------------------


async def test_a_product_created_in_another_branch_keeps_its_stock_there(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=5, branch=other, min_stock=2)

    assert product["stock"] == 5
    assert await _legacy_stock(db_session, product["id"]) == 0
    row = await _row(db_session, product["id"], other)
    assert (row.quantity, row.min_stock) == (5, 2)
    assert await _seen_stock(client, product["id"], other) == 5
    assert await _seen_stock(client, product["id"]) == 0


async def test_adjusting_stock_in_another_branch_never_touches_the_primary(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=10)

    added = await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 4}, headers=_at(other))
    assert added.status_code == 200, added.text
    assert added.json()["stock"] == 4
    assert await _legacy_stock(db_session, product["id"]) == 10
    assert (await _row(db_session, product["id"], other)).quantity == 4

    too_much = await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": -5}, headers=_at(other))
    assert too_much.status_code == 409
    assert too_much.json()["stock_conflicts"][0]["available_stock"] == 4

    movement = (
        await db_session.execute(
            select(StockMovementModel).where(StockMovementModel.product_id == UUID(product["id"]), StockMovementModel.quantity_delta == 4)
        )
    ).scalar_one()
    assert (movement.branch_id, movement.stock_after) == (other, 4)

    history = (await client.get(f"{API}/products/{product['id']}/stock-movements", headers=_at(other))).json()
    assert [item["quantity_delta"] for item in history["items"]] == [4]


async def test_a_branch_without_a_row_has_zero_stock_and_cannot_sell(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=10)
    await _open_day(client, other)

    response = await _sell(client, product["id"], 1, other)
    assert response.status_code == 409
    assert response.json()["stock_conflicts"][0]["available_stock"] == 0
    assert await _legacy_stock(db_session, product["id"]) == 10
    assert await _row(db_session, product["id"], other) is None


async def test_editing_the_product_in_another_branch_keeps_the_primary_numbers(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=10, min_stock=3)
    await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 2}, headers=_at(other))

    edited = await client.patch(
        f"{API}/products/{product['id']}", json={"price": "6.50", "min_stock": 1}, headers=_at(other)
    )
    assert edited.status_code == 200, edited.text
    assert (edited.json()["stock"], edited.json()["min_stock"]) == (2, 1)
    db_session.expire_all()
    model = await db_session.get(ProductModel, UUID(product["id"]))
    assert (model.stock, model.min_stock, str(model.price)) == (10, 3, "6.50")
    assert (await _row(db_session, product["id"], other)).min_stock == 1


async def test_low_stock_is_counted_per_branch(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=10, min_stock=2)
    await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 1}, headers=_at(other))

    low_here = {p["id"] for p in (await client.get(f"{API}/products/low-stock", headers=_at(other))).json()}
    low_primary = {p["id"] for p in (await client.get(f"{API}/products/low-stock")).json()}
    assert product["id"] in low_here
    assert product["id"] not in low_primary


# --- Caja y ventas -------------------------------------------------------------------------


async def test_each_branch_opens_its_own_day_and_sells_its_own_stock(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=10)
    await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 6}, headers=_at(other))

    await _open_day(client)
    await _open_day(client, other)
    days = (await db_session.execute(select(StoreBusinessDayModel).where(StoreBusinessDayModel.store_id == STORE_ID))).scalars().all()
    assert {day.branch_id for day in days if day.status == "open"} == {await _primary(db_session), other}

    sold_here = await _sell(client, product["id"], 2, other)
    assert sold_here.status_code == 201, sold_here.text
    sold_primary = await _sell(client, product["id"], 1)
    assert sold_primary.status_code == 201, sold_primary.text

    assert await _legacy_stock(db_session, product["id"]) == 9
    assert (await _row(db_session, product["id"], other)).quantity == 4
    sale = await db_session.get(SaleModel, UUID(sold_here.json()["id"]))
    assert sale.branch_id == other
    other_day = (await client.get(f"{API}/store-day/current", headers=_at(other))).json()
    assert sale.business_day_id == UUID(other_day["id"])

    listed_here = {s["id"] for s in (await client.get(f"{API}/sales", headers=_at(other))).json()["items"]}
    listed_primary = {s["id"] for s in (await client.get(f"{API}/sales")).json()["items"]}
    assert listed_here == {sold_here.json()["id"]}
    assert listed_primary == {sold_primary.json()["id"]}


async def test_closing_one_branch_leaves_the_other_open(client, db_session):
    other = await _other_branch(db_session)
    await _open_day(client)
    await _open_day(client, other)

    closed = await client.post(f"{API}/store-day/close", json={"counted_cash_amount": "0"}, headers=_at(other))
    assert closed.status_code == 200, closed.text
    assert (await client.get(f"{API}/store-day/current", headers=_at(other))).json()["status"] == "closed"
    assert (await client.get(f"{API}/store-day/current")).json()["status"] == "open"


async def test_voiding_returns_the_stock_to_the_branch_of_the_sale(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=10)
    await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 5}, headers=_at(other))
    await _open_day(client, other)
    sale = (await _sell(client, product["id"], 3, other)).json()

    # El dueño la anula desde la Principal: el stock vuelve a la otra sucursal.
    voided = await client.post(f"{API}/sales/{sale['id']}/void", json={"reason": "Se cobró dos veces"})
    assert voided.status_code == 200, voided.text
    assert (await _row(db_session, product["id"], other)).quantity == 5
    assert await _legacy_stock(db_session, product["id"]) == 10


async def test_cash_movements_are_of_the_branch_day(client, db_session):
    other = await _other_branch(db_session)
    await _open_day(client)
    await _open_day(client, other)
    created = await client.post(
        f"{API}/cash-movements",
        json={"movement_type": "cash_in", "amount": "15.00", "reason": "Cambio para la caja"},
        headers=_at(other),
    )
    assert created.status_code == 201, created.text

    here = (await client.get(f"{API}/cash-movements", headers=_at(other))).json()["items"]
    primary = (await client.get(f"{API}/cash-movements")).json()["items"]
    assert [m["id"] for m in here] == [created.json()["id"]]
    assert primary == []


# --- Lotes y lugares -----------------------------------------------------------------------


def _soon(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def test_batches_belong_to_their_branch(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=4, expires_on=_soon(20))
    added = await client.patch(
        f"{API}/products/{product['id']}/stock", json={"quantity": 3, "expires_on": _soon(10)}, headers=_at(other)
    )
    assert added.status_code == 200, added.text

    here = (await client.get(f"{API}/products/{product['id']}/batches", headers=_at(other))).json()["items"]
    primary = (await client.get(f"{API}/products/{product['id']}/batches")).json()["items"]
    assert [b["quantity_remaining"] for b in here] == [3]
    assert [b["quantity_remaining"] for b in primary] == [4]

    await _open_day(client, other)
    assert (await _sell(client, product["id"], 2, other)).status_code == 201
    db_session.expire_all()
    batches = (
        await db_session.execute(select(ProductBatchModel).where(ProductBatchModel.product_id == UUID(product["id"])))
    ).scalars().all()
    remaining = {batch.branch_id: batch.quantity_remaining for batch in batches}
    assert remaining == {await _primary(db_session): 4, other: 1}
    consumption = (await db_session.execute(select(BatchConsumptionModel))).scalars().all()
    assert {c.branch_id for c in consumption} == {other}


async def test_locations_are_of_the_branch(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client)
    primary_spot = (await client.post(f"{API}/store-locations", json={"zone": "Pasillo 1"})).json()
    other_spot = (await client.post(f"{API}/store-locations", json={"zone": "Vitrina"}, headers=_at(other))).json()

    assert [loc["id"] for loc in (await client.get(f"{API}/store-locations", headers=_at(other))).json()["items"]] == [other_spot["id"]]
    assert [loc["id"] for loc in (await client.get(f"{API}/store-locations")).json()["items"]] == [primary_spot["id"]]

    # Un lugar de otra sucursal no se puede asignar aquí.
    wrong = await client.put(
        f"{API}/products/{product['id']}/locations",
        json={"items": [{"location_id": primary_spot["id"], "kind": "display"}]},
        headers=_at(other),
    )
    assert wrong.status_code in (400, 404, 422), wrong.text

    assert (
        await client.put(
            f"{API}/products/{product['id']}/locations",
            json={"items": [{"location_id": primary_spot["id"], "kind": "display"}]},
        )
    ).status_code == 200
    assert (
        await client.put(
            f"{API}/products/{product['id']}/locations",
            json={"items": [{"location_id": other_spot["id"], "kind": "display"}]},
            headers=_at(other),
        )
    ).status_code == 200
    # Asignar en una sucursal no borra lo de la otra.
    primary_detail = (await client.get(f"{API}/products/{product['id']}")).json()
    other_detail = (await client.get(f"{API}/products/{product['id']}", headers=_at(other))).json()
    assert [loc["label"] for loc in primary_detail["locations"]] == ["Pasillo 1"]
    assert [loc["label"] for loc in other_detail["locations"]] == ["Vitrina"]


# --- Sincronización y sin sucursal ---------------------------------------------------------


async def test_offline_sales_of_another_branch_take_its_stock(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=10)
    await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 5}, headers=_at(other))
    await _open_day(client, other)

    change = {
        "client_change_id": f"sale-{uuid4()}",
        "entity": "sale",
        "operation": "create",
        "entity_id": str(uuid4()),
        "client_created_at": datetime.now(UTC).isoformat(),
        "payload": {"payment_method": "efectivo", "items": [{"product_id": product["id"], "quantity": 2}]},
    }
    pushed = await client.post(
        f"{API}/sync/push", json={"device_id": "device-3a", "changes": [change]}, headers=_at(other)
    )
    assert pushed.json()["results"][0]["status"] == "accepted", pushed.text
    assert (await _row(db_session, product["id"], other)).quantity == 3
    assert await _legacy_stock(db_session, product["id"]) == 10

    pulled = await client.post(
        f"{API}/sync/pull", json={"device_id": "device-3a", "since": "1970-01-01T00:00:00Z"}, headers=_at(other)
    )
    payload = next(c["payload"] for c in pulled.json()["changes"] if c["entity_id"] == product["id"])
    assert payload["stock"] == 3


async def test_the_public_catalog_shows_the_primary_stock(client, db_session):
    other = await _other_branch(db_session)
    product = await _product(client, stock=0)
    await client.patch(f"{API}/products/{product['id']}/stock", json={"quantity": 7}, headers=_at(other))

    from src.infrastructure.database.repositories.product_repository import ProductRepository

    # Sin contexto (catálogo público, tareas): la Principal.
    seen = await ProductRepository(db_session).get_public_by_id(STORE_ID, UUID(product["id"]))
    assert seen.stock == 0


async def test_one_branch_store_behaves_as_before(client, db_session):
    product = await _product(client, stock=8, min_stock=2)
    await _open_day(client)
    assert (await _sell(client, product["id"], 3)).status_code == 201
    assert await _legacy_stock(db_session, product["id"]) == 5
    db_session.expire_all()
    model = await db_session.get(ProductModel, UUID(product["id"]))
    assert model.min_stock == 2
    movements = (
        await db_session.execute(select(StockMovementModel).where(StockMovementModel.product_id == UUID(product["id"])))
    ).scalars().all()
    assert {m.branch_id for m in movements} == {await _primary(db_session)}


async def test_after_a_day_in_two_branches_the_reconciliation_is_clean(client, db_session):
    from src.infrastructure.database.stock_reconciliation import reconcile_stock

    other = await _other_branch(db_session)
    product = await _product(client, stock=10, min_stock=2, expires_on=_soon(30))
    await client.patch(
        f"{API}/products/{product['id']}/stock", json={"quantity": 6, "expires_on": _soon(5)}, headers=_at(other)
    )
    await _open_day(client)
    await _open_day(client, other)
    sale = (await _sell(client, product["id"], 4, other)).json()
    assert (await _sell(client, product["id"], 3)).status_code == 201
    await client.post(f"{API}/sales/{sale['id']}/void", json={"reason": "Error de cobro"})
    await client.patch(f"{API}/products/{product['id']}", json={"min_stock": 1}, headers=_at(other))

    # La Principal sigue igual a products (escritura doble) y los lotes de cada sucursal
    # no pasan su stock.
    report = await reconcile_stock(db_session)
    assert report["problems"] == 0, report
    assert await _legacy_stock(db_session, product["id"]) == 7
    assert (await _row(db_session, product["id"], other)).quantity == 6
