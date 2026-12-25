"""Plan Internacional I1: país, moneda y zona de cada negocio.

- Una tienda de siempre queda en Bolivia (BOB, es-BO, La Paz) y la sesión y el catálogo lo
  dicen: nada cambia para las 2 tiendas de producción.
- El dueño cambia país, moneda y zona juntos; se validan contra el catálogo.
- La moneda queda fija al abrir la primera caja (D-I3); la zona no se cambia con la caja
  abierta.
- Solo el dueño (store.manage).
"""

from sqlalchemy import select

from src.config.settings import settings
from src.domain.entities.countries import COUNTRIES, CURRENCIES, resolve_store_locale
from src.infrastructure.database.models.store_model import StoreModel
from src.presentation import dependencies
from tests.integration.test_branch_operations_3a import _open_day, _product, _sell
from tests.integration.test_read_only_mode import _fake_sign_in
from tests.people import set_role

API = "/api/v1"


async def _store(db_session) -> StoreModel:
    db_session.expire_all()
    return (await db_session.execute(select(StoreModel).where(StoreModel.id == dependencies.DEV_STORE_ID))).scalar_one()


async def test_a_store_of_always_stays_in_bolivia(client, db_session):
    body = (await client.get(f"{API}/store/locale")).json()

    assert (body["country"], body["currency"], body["locale"], body["timezone"]) == (
        "BO",
        "BOB",
        "es-BO",
        "America/La_Paz",
    )
    assert body["currency_locked"] is False and body["timezone_locked"] is False
    assert {c["code"] for c in body["countries"]} == set(COUNTRIES)
    assert {c["code"]: c["decimals"] for c in body["currencies"]}["CLP"] == 0
    store = (await client.get(f"{API}/store")).json()
    assert (store["country"], store["currency"], store["locale"]) == ("BO", "BOB", "es-BO")


async def test_the_session_says_how_to_format(client, db_session, monkeypatch):
    _fake_sign_in(monkeypatch)
    monkeypatch.setattr(settings, "DEBUG", False)  # el login real (en DEBUG hay otro de prueba)
    login = await client.post(f"{API}/auth/login", json={"email": "dev@local.dev", "password": "whatever-123"})
    assert login.status_code == 200, login.text
    user = login.json()["user"]
    assert {k: user[k] for k in ("country", "currency", "locale", "timezone", "currency_decimals")} == {
        "country": "BO",
        "currency": "BOB",
        "locale": "es-BO",
        "timezone": "America/La_Paz",
        "currency_decimals": 2,
    }
    assert (user["phone_prefix"], user["tax_id_label"]) == ("591", "NIT")

    monkeypatch.setattr(settings, "DEBUG", True)
    assert (await client.patch(f"{API}/store/locale", json={"country": "CL"})).status_code == 200
    monkeypatch.setattr(settings, "DEBUG", False)
    user = (await client.post(f"{API}/auth/login", json={"email": "dev@local.dev", "password": "x-123456"})).json()["user"]
    assert (user["currency"], user["locale"], user["currency_decimals"], user["phone_prefix"]) == ("CLP", "es-CL", 0, "56")


async def test_the_owner_changes_country_currency_and_zone_together(client, db_session):
    # Solo el país: moneda, formato y zona salen de él.
    response = await client.patch(f"{API}/store/locale", json={"country": "CL"})
    assert response.status_code == 200, response.text
    store = await _store(db_session)
    assert (store.country, store.currency, store.locale, store.timezone) == ("CL", "CLP", "es-CL", "America/Santiago")

    # Perú trabajando en dólares, y Brasil con otra de sus zonas.
    assert (await client.patch(f"{API}/store/locale", json={"country": "PE", "currency": "USD"})).status_code == 200
    store = await _store(db_session)
    assert (store.country, store.currency, store.locale, store.timezone) == ("PE", "USD", "es-PE", "America/Lima")
    response = await client.patch(f"{API}/store/locale", json={"country": "br", "timezone": "America/Manaus"})
    assert response.json()["timezone"] == "America/Manaus" and response.json()["currency"] == "BRL"


async def test_invalid_choices_are_rejected_and_change_nothing(client, db_session):
    for body, message in (
        ({"country": "XX"}, "País no disponible"),
        ({"country": "CL", "currency": "BOB"}, "tiene que ser CLP o USD"),
        ({"country": "BO", "timezone": "America/Santiago"}, "Zona horaria no disponible"),
        ({"country": "BO", "timezone": "Mars/Base"}, "Zona horaria no disponible"),
    ):
        response = await client.patch(f"{API}/store/locale", json=body)
        assert response.status_code in (400, 422), (body, response.text)
        assert message in response.text, response.text
    store = await _store(db_session)
    assert (store.country, store.currency, store.timezone) == ("BO", "BOB", "America/La_Paz")


async def test_the_currency_is_fixed_after_the_first_cash_day(client, db_session):
    await _open_day(client)  # abrir la primera caja ya fija la moneda (aunque no haya ventas)

    locked = await client.patch(f"{API}/store/locale", json={"country": "CL"})

    assert locked.status_code == 409
    assert "La moneda no se puede cambiar" in locked.json()["detail"]
    body = (await client.get(f"{API}/store/locale")).json()
    assert body["currency_locked"] is True and body["currency"] == "BOB"


async def test_with_sales_the_currency_stays_but_the_zone_moves_once_the_day_is_closed(client, db_session):
    product = await _product(client, stock=5)
    await _open_day(client)
    assert (await _sell(client, product["id"], 1)).status_code == 201

    # Con la caja abierta no se mueve la zona.
    open_day = await client.patch(f"{API}/store/locale", json={"country": "BO", "timezone": "America/La_Paz"})
    assert open_day.status_code == 200  # lo mismo de siempre: no cambia nada
    assert (await client.get(f"{API}/store/locale")).json()["timezone_locked"] is True

    # Con ventas, otra moneda no (Ecuador trabaja en USD).
    assert (await client.patch(f"{API}/store/locale", json={"country": "EC"})).status_code == 409

    store = await _store(db_session)
    assert (store.currency, store.timezone) == ("BOB", "America/La_Paz")


async def test_the_zone_cannot_move_while_the_day_is_open(client, db_session):
    store = await _store(db_session)
    store.country, store.currency, store.locale, store.timezone = "MX", "MXN", "es-MX", "America/Mexico_City"
    await db_session.commit()
    await _open_day(client)

    response = await client.patch(f"{API}/store/locale", json={"country": "MX", "timezone": "America/Cancun"})

    assert response.status_code == 409
    assert response.json()["detail"] == "Cierra la caja antes de cambiar la zona horaria."
    closed = await client.post(f"{API}/store-day/close", json={"counted_cash_amount": "0"})
    assert closed.status_code in (200, 201), closed.text
    moved = await client.patch(f"{API}/store/locale", json={"country": "MX", "timezone": "America/Cancun"})
    assert moved.status_code == 200, moved.text
    assert (await _store(db_session)).timezone == "America/Cancun"


async def test_only_the_owner_sees_or_changes_it(client, db_session):
    await set_role(db_session, dependencies.DEV_USER_ID, "cashier")

    assert (await client.get(f"{API}/store/locale")).status_code == 403
    assert (await client.patch(f"{API}/store/locale", json={"country": "CL"})).status_code == 403
    assert (await _store(db_session)).currency == "BOB"


async def test_the_public_catalog_shows_the_store_currency(client, db_session):
    assert (await client.patch(f"{API}/store", json={"storefront_slug": "tienda-chile", "storefront_enabled": True})).status_code == 200
    assert (await client.get(f"{API}/public/storefront/tienda-chile")).json()["currency"] == "BOB"

    await client.patch(f"{API}/store/locale", json={"country": "CL"})

    public = (await client.get(f"{API}/public/storefront/tienda-chile")).json()
    assert (public["currency"], public["locale"], public["phone_prefix"]) == ("CLP", "es-CL", "56")


def test_every_country_resolves_with_its_own_defaults():
    for code, country in COUNTRIES.items():
        resolved = resolve_store_locale(code)
        assert (resolved.currency, resolved.locale, resolved.timezone) == (
            country.currency,
            country.locale,
            country.default_timezone,
        )
        assert country.currency in CURRENCIES
        for zone in country.timezones:
            assert resolve_store_locale(code, timezone=zone).timezone == zone
