"""Stock por sucursal, Fase 1b (plan de sucursales §8.1).

- Escritura doble: cada camino que cambia el stock deja la fila de la Principal en
  `product_stock` igual a `products.stock` (triggers de la base, en SQLite y Postgres; desde
  la Fase 6a se escribe en `product_stock` y la 067 copia de vuelta).
- Todas las pantallas, filtros, catálogo y sincronización leen `product_stock` (Fase 6a:
  sin `STOCK_READ_SOURCE`).
- La conciliación da 0 cuando todo cuadra y encuentra cada tipo de diferencia.
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text, update

from src.infrastructure.database.models import BranchModel, ProductModel, ProductStockModel
from src.infrastructure.database.stock_reconciliation import reconcile_stock, run_daily_reconciliation
from src.presentation import dependencies

SINCE = datetime(2020, 1, 1, tzinfo=UTC).isoformat()


@pytest.fixture
def read_branch():
    """Fase 6a: siempre se lee product_stock; queda para no tocar las pruebas que lo piden."""


async def _primary_row(session, product_id) -> ProductStockModel | None:
    session.expire_all()
    return (
        await session.execute(
            select(ProductStockModel)
            .join(BranchModel, BranchModel.id == ProductStockModel.branch_id)
            .where(ProductStockModel.product_id == UUID(str(product_id)), BranchModel.is_primary.is_(True))
        )
    ).scalar_one_or_none()


async def _legacy(session, product_id) -> tuple[int, int]:
    session.expire_all()
    product = await session.get(ProductModel, UUID(str(product_id)))
    return product.stock, product.min_stock


async def _assert_mirrored(session, product_id, stock: int, min_stock: int | None = None) -> None:
    legacy_stock, legacy_min = await _legacy(session, product_id)
    row = await _primary_row(session, product_id)
    assert row is not None
    assert (legacy_stock, row.quantity) == (stock, stock)
    assert row.min_stock == legacy_min
    if min_stock is not None:
        assert row.min_stock == min_stock


async def _product(client, **overrides) -> str:
    payload = {"name": f"Arroz {uuid4().hex[:6]}", "price": "10.00", "stock": 10, **overrides}
    response = await client.post("/api/v1/products", json=payload)
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def _open_day(client) -> None:
    current = await client.get("/api/v1/store-day/current")
    if current.json()["status"] != "open":
        assert (await client.post("/api/v1/store-day/open")).status_code == 201


def _change(client_change_id: str, entity: str, operation: str, entity_id: str, payload: dict) -> dict:
    return {
        "client_change_id": client_change_id,
        "entity": entity,
        "operation": operation,
        "entity_id": entity_id,
        "client_created_at": datetime.now(UTC).isoformat(),
        "payload": payload,
    }


async def _push(client, *changes) -> list[dict]:
    response = await client.post("/api/v1/sync/push", json={"device_id": "device-1b", "changes": list(changes)})
    assert response.status_code == 200, response.text
    return response.json()["results"]


async def _set_branch_stock(session, product_id, quantity: int, min_stock: int | None = None) -> None:
    """Cambia solo product_stock (sin tocar products): para ver de dónde se lee."""
    values = {"quantity": quantity}
    if min_stock is not None:
        values["min_stock"] = min_stock
    await session.execute(
        update(ProductStockModel).where(ProductStockModel.product_id == UUID(str(product_id))).values(**values)
    )
    await session.commit()


async def _diverge(session, product_id, quantity: int) -> None:
    """Deja la Principal distinta de products **sin** los triggers (simula un error): solo
    así se puede ver que la conciliación lo encuentra, porque con ellos se igualan solos."""
    from tests.conftest import IS_SQLITE

    from src.infrastructure.database.models.product_stock_model import SQLITE_MIRROR_BACK_TRIGGERS_SQL

    names = ("trg_product_stock_mirror_back_insert", "trg_product_stock_mirror_back_update")
    if IS_SQLITE:
        for name in names:
            await session.execute(text(f"DROP TRIGGER IF EXISTS {name}"))
    else:
        await session.execute(text("ALTER TABLE product_stock DISABLE TRIGGER trg_product_stock_mirror_back"))
    await session.execute(
        update(ProductStockModel).where(ProductStockModel.product_id == UUID(str(product_id))).values(quantity=quantity)
    )
    if IS_SQLITE:
        for sql in SQLITE_MIRROR_BACK_TRIGGERS_SQL:
            await session.execute(text(sql))
    else:
        await session.execute(text("ALTER TABLE product_stock ENABLE TRIGGER trg_product_stock_mirror_back"))
    await session.commit()


# --- Escritura doble: cada camino ----------------------------------------------------------


async def test_creating_a_product_creates_its_primary_row(client, db_session):
    product_id = await _product(client, stock=7, min_stock=3)

    await _assert_mirrored(db_session, product_id, 7, min_stock=3)
    row = await _primary_row(db_session, product_id)
    assert row.store_id == dependencies.DEV_STORE_ID
    assert row.version == 1


async def test_sale_and_void_move_both_stocks(client, db_session):
    product_id = await _product(client, stock=10)
    await _open_day(client)

    sale = await client.post("/api/v1/sales", json={"items": [{"product_id": product_id, "quantity": 3}]})
    assert sale.status_code == 201
    await _assert_mirrored(db_session, product_id, 7)

    voided = await client.post(f"/api/v1/sales/{sale.json()['id']}/void", json={"reason": "error"})
    assert voided.status_code == 200
    await _assert_mirrored(db_session, product_id, 10)


async def test_manual_adjustment_and_min_stock_edit(client, db_session):
    product_id = await _product(client, stock=5, min_stock=1)

    assert (await client.patch(f"/api/v1/products/{product_id}/stock", json={"quantity": -5})).status_code == 200
    await _assert_mirrored(db_session, product_id, 0)

    assert (await client.patch(f"/api/v1/products/{product_id}", json={"min_stock": 4})).status_code == 200
    await _assert_mirrored(db_session, product_id, 0, min_stock=4)


async def test_editing_other_fields_does_not_bump_the_stock_version(client, db_session):
    product_id = await _product(client, stock=5)

    assert (await client.patch(f"/api/v1/products/{product_id}", json={"price": "11.00"})).status_code == 200
    assert (await _primary_row(db_session, product_id)).version == 1

    await client.patch(f"/api/v1/products/{product_id}/stock", json={"quantity": 2})
    assert (await _primary_row(db_session, product_id)).version == 2


async def test_offline_sale_stock_movement_and_product_upsert(client, db_session):
    product_id = await _product(client, stock=10)
    await _open_day(client)

    [sale] = await _push(
        client,
        _change(
            "sale-1b",
            "sale",
            "create",
            str(uuid4()),
            {"items": [{"product_id": product_id, "quantity": 2}], "payment_method": "efectivo"},
        ),
    )
    assert sale["status"] == "accepted", sale
    await _assert_mirrored(db_session, product_id, 8)

    [movement] = await _push(
        client,
        _change(
            "move-1b",
            "stock_movement",
            "create",
            product_id,
            {"product_id": product_id, "quantity_delta": 4, "movement_type": "manual_adjustment"},
        ),
    )
    assert movement["status"] == "accepted", movement
    await _assert_mirrored(db_session, product_id, 12)

    new_id = str(uuid4())
    [upsert] = await _push(
        client,
        _change("upsert-1b", "product", "upsert", new_id, {"name": "Fideos", "price": "4.00", "stock": 6, "min_stock": 2}),
    )
    assert upsert["status"] == "accepted", upsert
    await _assert_mirrored(db_session, new_id, 6, min_stock=2)

    [again] = await _push(
        client,
        _change("upsert-1b-2", "product", "upsert", new_id, {"name": "Fideos", "price": "4.00", "stock": 1, "min_stock": 2}),
    )
    assert again["status"] == "accepted", again
    await _assert_mirrored(db_session, new_id, 1)


async def test_csv_import(client, db_session):
    content = "name,price,stock,min_stock\nYerba,8.00,9,2\nCafe,15.00,0,1\n"
    response = await client.post("/api/v1/products/import", files={"file": ("p.csv", content, "text/csv")})
    assert response.status_code == 201, response.text
    products = (await client.get("/api/v1/products")).json()["items"]
    for product in products:
        await _assert_mirrored(db_session, product["id"], product["stock"], min_stock=product["min_stock"])
    assert sorted(p["stock"] for p in products) == [0, 9]


async def test_a_product_of_a_new_store_gets_its_row(db_session):
    # Negocio y producto en la misma transacción (registro con catálogo de ejemplo).
    from src.infrastructure.database.models import StoreModel

    store_id, product_id = uuid4(), uuid4()
    db_session.add(StoreModel(id=store_id, name="Nueva", timezone="America/La_Paz"))
    await db_session.flush()
    db_session.add(ProductModel(id=product_id, store_id=store_id, name="Sal", price=3, stock=4, min_stock=1))
    await db_session.commit()

    row = await _primary_row(db_session, product_id)
    assert (row.store_id, row.quantity) == (store_id, 4)


async def test_after_a_full_day_the_reconciliation_is_clean(client, db_session):
    a = await _product(client, stock=10, min_stock=2)
    b = await _product(client, stock=3, expires_on=(date.today() + timedelta(days=20)).isoformat())
    await _open_day(client)
    sale = await client.post(
        "/api/v1/sales",
        json={"items": [{"product_id": a, "quantity": 4}, {"product_id": b, "quantity": 1}]},
    )
    assert sale.status_code == 201
    await client.patch(f"/api/v1/products/{b}/stock", json={"quantity": 5})
    await client.post(f"/api/v1/sales/{sale.json()['id']}/void", json={"reason": "x"})
    await client.delete(f"/api/v1/products/{a}")

    report = await reconcile_stock(db_session)
    assert report["problems"] == 0, report
    assert report["products"] == 2


# --- Lectura (Fase 6a: siempre product_stock) ---------------------------------------------


def test_a_leftover_stock_read_source_variable_is_ignored(monkeypatch):
    """Fase 6a: si `STOCK_READ_SOURCE` sigue en Dokploy, la API arranca igual."""
    from src.config.settings import Settings

    monkeypatch.setenv("STOCK_READ_SOURCE", "legacy")
    assert not hasattr(Settings(), "STOCK_READ_SOURCE")


async def test_branch_source_is_used_by_every_read(client, db_session, read_branch):
    plenty = await _product(client, name="Martillo", stock=0, min_stock=1)
    empty = await _product(client, name="Clavos", stock=9, min_stock=1)
    # Al revés que en products: así un lugar que siga leyendo products falla.
    await _set_branch_stock(db_session, plenty, 30)
    await _set_branch_stock(db_session, empty, 0)

    listed = {p["name"]: p["stock"] for p in (await client.get("/api/v1/products")).json()["items"]}
    assert listed == {"Martillo": 30, "Clavos": 0}

    def names(response):
        return [p["name"] for p in response.json()["items"]]

    assert names(await client.get("/api/v1/products", params={"stock": "available"})) == ["Martillo"]
    assert names(await client.get("/api/v1/products", params={"stock": "out"})) == ["Clavos"]
    assert names(await client.get("/api/v1/products", params={"stock": "low"})) == ["Clavos"]
    by_stock = await client.get("/api/v1/products", params={"sort": "stock", "direction": "desc"})
    assert names(by_stock) == ["Martillo", "Clavos"]
    assert [p["name"] for p in (await client.get("/api/v1/products/low-stock")).json()] == ["Clavos"]
    pos = (await client.get("/api/v1/products/pos")).json()["items"]
    assert {p["name"]: p["stock"] for p in pos} == {"Martillo": 30, "Clavos": 0}

    pull = await client.post("/api/v1/sync/pull", json={"device_id": "d", "since": SINCE})
    pulled = {c["payload"]["name"]: c["payload"]["stock"] for c in pull.json()["changes"] if c["entity"] == "product"}
    assert pulled == {"Martillo": 30, "Clavos": 0}

    export = await client.get("/api/v1/exports/products.csv")
    assert export.status_code == 200
    assert "Martillo" in export.text and ",30," in export.text


async def test_branch_source_in_the_public_catalog(client, db_session, read_branch):
    response = await client.patch(
        "/api/v1/store",
        json={
            "storefront_slug": "tienda-1b",
            "storefront_enabled": True,
            "storefront_settings": {"hide_out_of_stock": True},
        },
    )
    assert response.status_code == 200, response.text
    shown = await _product(client, name="Pala", stock=0)
    hidden = await _product(client, name="Balde", stock=4)
    await _set_branch_stock(db_session, shown, 2)
    await _set_branch_stock(db_session, hidden, 0)

    items = (await client.get("/api/v1/public/storefront/tienda-1b/products")).json()["items"]
    assert [(i["name"], i["available"]) for i in items] == [("Pala", True)]


async def test_branch_source_without_a_row_reads_zero(client, db_session, read_branch):
    product_id = await _product(client, stock=6, min_stock=2)
    await db_session.execute(text("DELETE FROM product_stock"))
    await db_session.commit()

    product = (await client.get(f"/api/v1/products/{product_id}")).json()
    assert (product["stock"], product["min_stock"]) == (0, 2)


async def test_writes_keep_working_with_the_branch_source(client, db_session, read_branch):
    product_id = await _product(client, stock=4)
    await _open_day(client)

    sale = await client.post("/api/v1/sales", json={"items": [{"product_id": product_id, "quantity": 4}]})
    assert sale.status_code == 201
    over = await client.post("/api/v1/sales", json={"items": [{"product_id": product_id, "quantity": 1}]})
    assert over.status_code == 409
    assert (await client.get(f"/api/v1/products/{product_id}")).json()["stock"] == 0
    await _assert_mirrored(db_session, product_id, 0)


# --- Conciliación ----------------------------------------------------------------------


async def test_reconciliation_finds_each_kind_of_difference(client, db_session):
    different = await _product(client, stock=5)
    missing = await _product(client, stock=5)
    over = await _product(client, stock=3, expires_on=(date.today() + timedelta(days=20)).isoformat())

    await _diverge(db_session, different, 4)
    await db_session.execute(text("DELETE FROM product_stock WHERE product_id = :p"), {"p": _db_id(missing)})
    await db_session.commit()
    # Lotes que suman más que el stock de su sucursal.
    await _diverge(db_session, over, 1)

    report = await reconcile_stock(db_session)
    checks = report["checks"]
    assert checks["different_from_primary"]["sample"] == sorted([different, over])
    assert checks["missing_primary_row"]["sample"] == [missing]
    assert checks["batches_over_branch_stock"]["sample"] == [over]
    assert checks["store_without_primary"]["count"] == 0
    assert checks["row_of_other_store"]["count"] == 0
    assert report["problems"] == 4


async def test_daily_job_logs_one_line_without_personal_data(client, db_session, caplog):
    product_id = await _product(client, name="Producto secreto", stock=5)
    assert await run_daily_reconciliation(db_session) == 0

    await _diverge(db_session, product_id, 1)
    with caplog.at_level("WARNING"):
        assert await run_daily_reconciliation(db_session) == 1
    [line] = [r.getMessage() for r in caplog.records if "stock_reconciliation" in r.getMessage()]
    assert product_id in line
    assert "secreto" not in line


def _db_id(product_id: str):
    # SQLite guarda el UUID como texto; Postgres como uuid.
    from tests.conftest import IS_SQLITE

    return product_id if IS_SQLITE else UUID(product_id)


# --- Fase 6a: se escribe product_stock y la 067 copia de vuelta -----------------------------


async def test_the_primary_row_is_copied_back_to_products_and_back_again(client, db_session):
    product_id = await _product(client, stock=5, min_stock=2)

    # Camino nuevo: la app cambia product_stock; products queda igual (volver atrás).
    await _set_branch_stock(db_session, product_id, 9, min_stock=3)
    db_session.expire_all()
    product = await db_session.get(ProductModel, UUID(product_id))
    assert (product.stock, product.min_stock) == (9, 3)

    # Camino del código anterior: escribe products; la Principal lo sigue, sin bucle.
    row = await _primary_row(db_session, product_id)
    version = row.version
    await db_session.execute(update(ProductModel).where(ProductModel.id == UUID(product_id)).values(stock=4))
    await db_session.commit()
    row = await _primary_row(db_session, product_id)
    assert (row.quantity, row.version) == (4, version + 1)
    assert (await reconcile_stock(db_session))["problems"] == 0


async def test_another_branch_is_not_copied_to_products(client, db_session):
    product_id = await _product(client, stock=5)
    other = uuid4()
    now = datetime.now(UTC)
    store_id = (await db_session.get(ProductModel, UUID(product_id))).store_id
    db_session.add(BranchModel(id=other, store_id=store_id, name="Centro", kind="store", is_primary=False,
                               is_active=True, created_at=now, updated_at=now))
    await db_session.flush()
    db_session.add(ProductStockModel(product_id=UUID(product_id), branch_id=other, store_id=store_id, quantity=40, min_stock=1))
    await db_session.commit()

    db_session.expire_all()
    assert (await db_session.get(ProductModel, UUID(product_id))).stock == 5


async def test_a_sale_and_an_adjustment_write_product_stock_and_keep_the_product_version(client, db_session):
    product_id = await _product(client, stock=10)
    before = (await client.get(f"/api/v1/products/{product_id}")).json()

    adjusted = await client.patch(f"/api/v1/products/{product_id}/stock", json={"quantity": -3})

    assert adjusted.status_code == 200, adjusted.text
    assert adjusted.json()["stock"] == 7
    assert adjusted.json()["version"] == before["version"] + 1  # como siempre en la Principal
    assert (await _primary_row(db_session, product_id)).quantity == 7
    shortage = await client.patch(f"/api/v1/products/{product_id}/stock", json={"quantity": -8})
    assert shortage.status_code == 409
    assert (await reconcile_stock(db_session))["problems"] == 0


_PG_ONLY = pytest.mark.skipif(
    __import__("tests.conftest", fromlist=["IS_SQLITE"]).IS_SQLITE, reason="el bloqueo de fila es de Postgres"
)


@_PG_ONLY
async def test_the_last_unit_sold_twice_at_once_is_sold_once(client, db_session):
    """Fase 6a: el bloqueo ahora es la fila de la Principal en product_stock."""
    import asyncio

    from sqlalchemy.ext.asyncio import async_sessionmaker

    from src.application.exceptions import StockConflictError
    from src.infrastructure.database.repositories.product_repository import ProductRepository

    product_id = UUID(await _product(client, stock=1))
    store_id = (await db_session.get(ProductModel, product_id)).store_id
    await db_session.commit()
    factory = async_sessionmaker(db_session.bind, expire_on_commit=False)
    first_inside = asyncio.Event()

    async def sell(hold: bool) -> str:
        async with factory() as session:
            if not hold:
                await asyncio.wait_for(first_inside.wait(), 10)
            try:
                await ProductRepository(session).update_stock(store_id, product_id, -1, movement_type="sale")
            except StockConflictError:
                await session.rollback()
                return "sin stock"
            if hold:
                first_inside.set()
                await asyncio.sleep(0.3)
            await session.commit()
            return "vendido"

    assert await asyncio.gather(sell(True), sell(False)) == ["vendido", "sin stock"]
    assert (await _primary_row(db_session, product_id)).quantity == 0
    assert (await db_session.get(ProductModel, product_id)).stock == 0


@_PG_ONLY
async def test_selling_in_the_middle_of_an_edit_does_not_deadlock(client, db_session, monkeypatch):
    """Orden de bloqueo de branch_stock.py: primero product_stock, después products.

    La edición se frena justo antes de escribir el mínimo y en ese momento entra una venta
    del mismo producto. Si `save` tocara `products` antes (el orden al revés), la edición
    tendría `products` y esperaría `product_stock`, y la venta al revés: Postgres cortaría
    una con "deadlock detected". Con el orden de la 6a, la venta pasa y la edición sigue."""
    import asyncio

    from sqlalchemy.ext.asyncio import async_sessionmaker

    from src.infrastructure.database import branch_stock
    from src.infrastructure.database.repositories.product_repository import ProductRepository

    product_id = UUID(await _product(client, stock=10, min_stock=2))
    store_id = (await db_session.get(ProductModel, product_id)).store_id
    await db_session.commit()
    factory = async_sessionmaker(db_session.bind, expire_on_commit=False)
    edit_paused, sale_done = asyncio.Event(), asyncio.Event()
    original = branch_stock.set_min_stock

    async def paused_set_min_stock(*args, **kwargs):
        edit_paused.set()
        await asyncio.wait_for(sale_done.wait(), 5)  # la venta tiene que poder terminar
        return await original(*args, **kwargs)

    monkeypatch.setattr(branch_stock, "set_min_stock", paused_set_min_stock)

    async def edit() -> None:
        async with factory() as session:
            repo = ProductRepository(session)
            product = await repo.get_by_id(store_id, product_id)
            product.min_stock = 5
            product.name = "Arroz editado"
            await repo.save(product)
            await session.commit()

    async def sale() -> None:
        await asyncio.wait_for(edit_paused.wait(), 10)
        async with factory() as session:
            await ProductRepository(session).update_stock(store_id, product_id, -1, movement_type="sale")
            await session.commit()
        sale_done.set()

    await asyncio.wait_for(asyncio.gather(edit(), sale()), 20)
    row = await _primary_row(db_session, product_id)
    assert (row.quantity, row.min_stock) == (9, 5)
    product = await db_session.get(ProductModel, product_id)
    assert (product.stock, product.min_stock, product.name) == (9, 5, "Arroz editado")
    assert (await reconcile_stock(db_session))["problems"] == 0
