"""Las descargas con from_date/to_date cortan el dia en la zona horaria de la tienda, no en UTC
(como Reportes). Antes, una venta a las 21:30 en La Paz (01:30 UTC del dia siguiente) salia en
el archivo del dia siguiente."""

import csv
from datetime import UTC, datetime
from io import StringIO

from sqlalchemy import update

from src.infrastructure.database.models import SaleModel, StockMovementModel, StoreModel
from src.presentation import dependencies

NIGHT_SALE_UTC = datetime(2026, 6, 8, 1, 30, tzinfo=UTC)  # 21:30 del 7 en La Paz, 10:30 del 8 en Tokio


def _ids(response):
    assert response.status_code == 200, response.text
    return [row["id"] for row in csv.DictReader(StringIO(response.text))]


async def _night_sale(client, db_session):
    product = (await client.post("/api/v1/products", json={"name": "Pan", "price": "1.00", "stock": 10})).json()
    if (await client.get("/api/v1/store-day/current")).json()["status"] != "open":
        assert (await client.post("/api/v1/store-day/open")).status_code == 201
    sale = (
        await client.post(
            "/api/v1/sales",
            json={"items": [{"product_id": product["id"], "quantity": 2}], "payment_method": "efectivo"},
        )
    ).json()
    await db_session.execute(update(SaleModel).where(SaleModel.id == sale["id"]).values(created_at=NIGHT_SALE_UTC))
    await db_session.execute(
        update(StockMovementModel)
        .where(StockMovementModel.product_id == product["id"])
        .values(created_at=NIGHT_SALE_UTC)
    )
    await db_session.commit()
    return sale


async def _set_timezone(db_session, name):
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    store.timezone = name
    await db_session.commit()


async def _day(client, path, day):
    return await client.get(f"/api/v1/exports/{path}", params={"from_date": day, "to_date": day})


async def test_night_sale_belongs_to_the_store_day_in_la_paz(client, db_session):
    await _set_timezone(db_session, "America/La_Paz")
    sale = await _night_sale(client, db_session)

    assert _ids(await _day(client, "sales.csv", "2026-06-07")) == [sale["id"]]
    assert _ids(await _day(client, "sales.csv", "2026-06-08")) == []
    movements = await _day(client, "stock-movements.csv", "2026-06-07")
    assert len(_ids(movements)) == 1
    assert _ids(await _day(client, "stock-movements.csv", "2026-06-08")) == []


async def test_each_store_uses_its_own_timezone(client, db_session):
    """La misma venta, en una tienda de Tokio, es del dia 8: no hay nada fijo en Bolivia."""
    await _set_timezone(db_session, "Asia/Tokyo")
    sale = await _night_sale(client, db_session)

    assert _ids(await _day(client, "sales.csv", "2026-06-07")) == []
    assert _ids(await _day(client, "sales.csv", "2026-06-08")) == [sale["id"]]


async def test_unknown_timezone_falls_back_to_la_paz(client, db_session):
    await _set_timezone(db_session, "Nowhere/Invalid")
    sale = await _night_sale(client, db_session)

    assert _ids(await _day(client, "sales.csv", "2026-06-07")) == [sale["id"]]


async def test_a_90_day_range_across_daylight_saving_is_accepted(client, db_session):
    """Santiago cambia de hora en septiembre: 90 dias de la tienda duran una hora mas en UTC."""
    await _set_timezone(db_session, "America/Santiago")
    response = await client.get(
        "/api/v1/exports/sales.csv", params={"from_date": "2026-08-01", "to_date": "2026-10-29"}
    )
    assert response.status_code == 200, response.text
