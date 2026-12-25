"""Plan Internacional I3: el backend respeta la moneda del negocio.

- Una moneda sin centavos (CLP, PYG) rechaza montos con centavos (422) en productos, caja,
  movimientos, rebajas, política de descuentos e importación CSV; Bolivia sigue igual.
- Un descuento por porcentaje se redondea a los decimales de la moneda (el total se puede
  cobrar).
- Los mensajes con montos usan la moneda del negocio.
- El tipo de cambio (boliviano) solo aparece en tiendas en BOB.
- El registro acepta el país; sin país es Bolivia; un país desconocido es 422.
"""

from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.domain.entities.countries import format_money, locale_for_new_store
from src.infrastructure.database.models import StoreModel, UserModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.sale_model import SaleModel
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.presentation import dependencies
from src.presentation.api.v1 import auth as auth_api
from tests.integration.test_branch_operations_3a import _open_day

API = "/api/v1"


async def _to_chile(client) -> None:
    response = await client.patch(f"{API}/store/locale", json={"country": "CL"})
    assert response.status_code == 200, response.text


async def _product(client, price: str, **extra):
    return await client.post(
        f"{API}/products", json={"name": f"Empanada {uuid4().hex[:5]}", "price": price, "stock": 10, **extra}
    )


# --- montos sin centavos -------------------------------------------------------------


def test_format_money_follows_each_currency():
    assert format_money(Decimal("1250"), "BOB") == "Bs 1.250,00"
    assert format_money(Decimal("1250"), "CLP") == "$ 1.250"
    assert format_money(Decimal("14.5"), "PEN") == "S/ 14,50"
    assert format_money(Decimal("1250"), "USD") == "US$ 1,250.00"
    assert format_money(Decimal("1250"), "BRL") == "R$ 1.250,00"
    assert format_money(Decimal("187.5"), "CLP") == "$ 188"


async def test_bolivia_still_takes_cents(client, db_session):
    response = await _product(client, "14.50", cost_price="10.25")
    assert response.status_code == 201, response.text
    assert response.json()["price"] == "14.50"


async def test_chile_rejects_cents_in_products(client, db_session):
    await _to_chile(client)

    ok = await _product(client, "1250", cost_price="900")
    assert ok.status_code == 201, ok.text
    for body in ({"price": "1250.50"}, {"price": "1250", "cost_price": "900.10"}):
        response = await _product(client, **body)
        assert response.status_code == 422, response.text
        assert "no usa centavos" in response.json()["detail"]

    # Al editar también.
    product_id = ok.json()["id"]
    response = await client.patch(f"{API}/products/{product_id}", json={"price": "1300.5"})
    assert response.status_code == 422 and "no usa centavos" in response.json()["detail"], response.text
    assert (await client.patch(f"{API}/products/{product_id}", json={"price": "1300"})).status_code == 200
    db_session.expire_all()
    assert (await db_session.get(ProductModel, product_id)).price == Decimal("1300.00")


async def test_chile_rejects_cents_in_cash(client, db_session):
    await _to_chile(client)

    bad = await client.post(f"{API}/store-day/open", json={"opening_cash_amount": "10000.50"})
    assert bad.status_code == 422 and bad.json()["detail"] == "Dinero inicial: esta moneda no usa centavos", bad.text
    opened = await client.post(f"{API}/store-day/open", json={"opening_cash_amount": "10000"})
    assert opened.status_code == 201, opened.text

    bad = await client.post(f"{API}/cash-movements", json={"movement_type": "cash_in", "amount": "2000.5"})
    assert bad.status_code == 422 and "no usa centavos" in bad.json()["detail"], bad.text
    ok = await client.post(f"{API}/cash-movements", json={"movement_type": "cash_in", "amount": "2000"})
    assert ok.status_code == 201, ok.text

    bad = await client.post(f"{API}/store-day/close", json={"counted_cash_amount": "12000.5"})
    assert bad.status_code == 422 and "no usa centavos" in bad.json()["detail"], bad.text
    closed = await client.post(f"{API}/store-day/close", json={"counted_cash_amount": "12050"})
    assert closed.status_code == 200, closed.text


async def test_chile_discount_policy_and_fixed_discount(client, db_session):
    await _to_chile(client)
    bad = await client.patch(
        f"{API}/store", json={"allow_manual_discount": True, "max_manual_discount_amount": "1000.5"}
    )
    assert bad.status_code == 422 and "no usa centavos" in bad.json()["detail"], bad.text
    ok = await client.patch(f"{API}/store", json={"allow_manual_discount": True, "max_manual_discount_amount": "1000"})
    assert ok.status_code == 200, ok.text

    product = (await _product(client, "1250")).json()
    await _open_day(client)
    sale = {"items": [{"product_id": product["id"], "quantity": 1}], "payment_method": "efectivo"}
    bad = await client.post(f"{API}/sales", json={**sale, "discount_type": "fixed", "discount_value": "100.5"})
    assert bad.status_code == 422 and "no usa centavos" in bad.json()["detail"], bad.text

    # Pasarse del límite: el mensaje dice el monto en pesos, no en Bs.
    over = await client.post(f"{API}/sales", json={**sale, "discount_type": "fixed", "discount_value": "2000"})
    assert over.status_code == 403, over.text
    assert over.json()["detail"] == "La rebaja máxima permitida es $ 1.000"


async def test_a_percentage_discount_is_rounded_to_whole_pesos(client, db_session):
    await _to_chile(client)
    await client.patch(f"{API}/store", json={"allow_percentage_discount": True, "max_percentage_discount": "50"})
    product = (await _product(client, "1250")).json()
    await _open_day(client)

    response = await client.post(
        f"{API}/sales",
        json={
            "items": [{"product_id": product["id"], "quantity": 1}],
            "payment_method": "efectivo",
            "discount_type": "percentage",
            "discount_value": "15",
        },
    )

    assert response.status_code == 201, response.text
    body = response.json()
    # 15 % de 1.250 = 187,50 → 188; el total (1.062) se puede cobrar en pesos.
    assert Decimal(body["discount_amount"]) == Decimal("188")
    assert Decimal(body["total"]) == Decimal("1062")
    db_session.expire_all()
    sale = await db_session.get(SaleModel, body["id"])
    assert sale.total == Decimal("1062.00")


async def test_a_product_percentage_discount_is_rounded_too(client, db_session):
    await _to_chile(client)
    await client.patch(f"{API}/store", json={"allow_percentage_discount": True, "max_percentage_discount": "50"})
    product = (await _product(client, "1250", discount_type="percentage", discount_value="15")).json()
    await _open_day(client)

    response = await client.post(
        f"{API}/sales", json={"items": [{"product_id": product["id"], "quantity": 1}], "payment_method": "efectivo"}
    )

    assert response.status_code == 201, response.text
    assert Decimal(response.json()["total"]) == Decimal("1062")


async def test_bolivia_percentage_discount_keeps_cents(client, db_session):
    await client.patch(f"{API}/store", json={"allow_percentage_discount": True, "max_percentage_discount": "50"})
    product = (await _product(client, "14.50")).json()
    await _open_day(client)

    response = await client.post(
        f"{API}/sales",
        json={
            "items": [{"product_id": product["id"], "quantity": 1}],
            "payment_method": "efectivo",
            "discount_type": "percentage",
            "discount_value": "15",
        },
    )

    assert response.status_code == 201, response.text
    assert Decimal(response.json()["discount_amount"]) == Decimal("2.18")  # 2,175 → 2,18 (como antes)


async def test_csv_import_in_chile_rejects_cents(client, db_session):
    await _to_chile(client)
    content = "name,price,stock,cost_price\nEmpanada,1250,5,900\nBebida,990.5,5,\nPan,500,5,300.25\n"

    response = await client.post(f"{API}/products/import", files={"file": ("productos.csv", content, "text/csv")})

    body = response.json()
    assert body["imported_count"] == 0
    assert sorted((e["row"], e["field"]) for e in body["errors"]) == [(2, "price"), (3, "cost_price")]
    assert "no usa centavos" in body["errors"][0]["message"]

    ok = await client.post(
        f"{API}/products/import", files={"file": ("productos.csv", "name,price,stock\nEmpanada,1250,5\n", "text/csv")}
    )
    assert ok.json()["imported_count"] == 1, ok.json()


async def test_an_offline_product_with_cents_in_chile_is_a_conflict(client, db_session):
    from datetime import UTC, datetime

    await _to_chile(client)

    def change(product_id: str, price: str) -> dict:
        return {
            "client_change_id": f"c-{product_id[:8]}",
            "entity": "product",
            "operation": "upsert",
            "entity_id": product_id,
            "client_created_at": datetime.now(UTC).isoformat(),
            "payload": {"name": f"Pan {product_id[:4]}", "price": price, "stock": 3},
        }

    bad_id, good_id = str(uuid4()), str(uuid4())
    response = await client.post(
        f"{API}/sync/push", json={"device_id": "cel-cl", "changes": [change(bad_id, "990.5"), change(good_id, "990")]}
    )

    assert response.status_code == 200, response.text
    results = {r["entity_id"]: r for r in response.json()["results"]}
    assert results[bad_id]["status"] == "conflict"
    assert "no usa centavos" in str(results[bad_id])
    assert results[good_id]["status"] == "accepted"  # el resto del envío sigue
    db_session.expire_all()
    assert await db_session.get(ProductModel, bad_id) is None


# --- tipo de cambio ------------------------------------------------------------------


async def test_the_exchange_rate_only_shows_in_bolivian_stores(client, db_session):
    rate = {"date": "2026-12-25", "source": "Oficial", "buy_price": "6.86", "sell_price": "6.96"}
    assert (await client.post(f"{API}/exchange-rates", json=rate)).status_code == 201

    assert len((await client.get(f"{API}/dashboard/summary")).json()["exchange_rates"]) == 1
    await _to_chile(client)
    assert (await client.get(f"{API}/dashboard/summary")).json()["exchange_rates"] == []


# --- registro con país ---------------------------------------------------------------


async def _registered_store(db_session, email: str) -> StoreModel:
    user = (await db_session.execute(select(UserModel).where(UserModel.email == email))).scalar_one()
    account = await UserRepository(db_session).get_by_id(user.id)
    return await db_session.get(StoreModel, account.store_id)


def _register_body(email: str, **extra) -> dict:
    return {"email": email, "password": "Password1!", "full_name": "Ana", "store_name": "Tienda Ana", **extra}


async def test_register_with_a_country(client, db_session):
    response = await client.post(f"{API}/auth/register", json=_register_body("ana@cl.test", country="cl"))

    assert response.status_code == 201, response.text
    store = await _registered_store(db_session, "ana@cl.test")
    assert (store.country, store.currency, store.locale, store.timezone) == ("CL", "CLP", "es-CL", "America/Santiago")


async def test_register_without_a_country_is_bolivia(client, db_session):
    response = await client.post(f"{API}/auth/register", json=_register_body("ana@bo.test"))

    assert response.status_code == 201, response.text
    store = await _registered_store(db_session, "ana@bo.test")
    assert (store.country, store.currency, store.locale, store.timezone) == ("BO", "BOB", "es-BO", "America/La_Paz")


async def test_register_with_an_unknown_country_is_rejected(client, db_session):
    response = await client.post(f"{API}/auth/register", json=_register_body("ana@xx.test", country="XX"))

    assert response.status_code == 422, response.text
    assert "País no disponible" in response.text
    assert (await db_session.execute(select(UserModel).where(UserModel.email == "ana@xx.test"))).first() is None


async def test_with_email_confirmation_the_country_waits_in_supabase(client, db_session, monkeypatch):
    calls: list[dict] = []

    class FakeAuth:
        def sign_up(self, credentials):
            calls.append(credentials)
            return SimpleNamespace(session=None, user=SimpleNamespace(id="u1"))

    monkeypatch.setattr(auth_api, "get_supabase_client", lambda: SimpleNamespace(auth=FakeAuth()))
    monkeypatch.setattr(settings, "DEBUG", False)

    response = await client.post(f"{API}/auth/register", json=_register_body("ana@pe.test", country="PE"))
    assert response.status_code == 201, response.text
    assert calls[0]["options"]["data"]["country"] == "PE"

    # Sin país (app vieja): Bolivia queda escrito.
    await client.post(f"{API}/auth/register", json=_register_body("ana2@bo.test"))
    assert calls[1]["options"]["data"]["country"] == "BO"


async def test_the_first_login_creates_the_store_in_the_chosen_country(client, db_session, monkeypatch):
    user_id, store_id = uuid4(), uuid4()
    response = SimpleNamespace(
        session=SimpleNamespace(access_token="tok", refresh_token="ref"),
        user=SimpleNamespace(
            id=str(user_id),
            email="nuevo@cl.test",
            user_metadata={
                "store_id": str(store_id),
                "store_name": "Almacén Nuevo",
                "full_name": "Nuevo",
                "role": "owner",
                "country": "CL",
            },
        ),
    )

    class FakeAuth:
        def sign_in_with_password(self, _payload):
            return response

    monkeypatch.setattr(auth_api, "get_supabase_client", lambda: SimpleNamespace(auth=FakeAuth()))
    monkeypatch.setattr(settings, "DEBUG", False)

    login = await client.post(f"{API}/auth/login", json={"email": "nuevo@cl.test", "password": "Password1!"})

    assert login.status_code == 200, login.text
    assert (login.json()["user"]["currency"], login.json()["user"]["currency_decimals"]) == ("CLP", 0)
    store = await db_session.get(StoreModel, store_id)
    assert (store.country, store.currency, store.timezone) == ("CL", "CLP", "America/Santiago")


@pytest.mark.parametrize("country", [None, "", "XX", "zz"])
def test_a_new_store_with_a_bad_country_is_bolivian(country):
    locale = locale_for_new_store(country)
    assert (locale.country, locale.currency, locale.timezone) == ("BO", "BOB", "America/La_Paz")


async def test_existing_stores_stay_bolivian(client, db_session):
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    assert (store.country, store.currency) == ("BO", "BOB")
