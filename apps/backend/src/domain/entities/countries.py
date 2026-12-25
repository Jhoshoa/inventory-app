"""Países, monedas y zonas horarias que puede elegir un negocio (plan Internacional §4.3).

Vive en código y no en la base: sumar un país es agregar una fila aquí (y en su espejo de
la web, `apps/web/src/lib/countries.ts`; una prueba revisa que coincidan).

Reglas (D-I4):

- El país fija el formato (`locale`) y sugiere la moneda y la zona horaria.
- La moneda es la del país o el dólar (p. ej. un negocio en Perú que trabaja en USD).
- La zona horaria es una de las del país (BR, MX, AR, CL tienen varias).
- Los decimales de cada moneda son los de ISO 4217, los mismos que usa
  `Intl.NumberFormat` en la web (CLP y PYG sin centavos).
"""

from dataclasses import dataclass
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_COUNTRY = "BO"
DEFAULT_CURRENCY = "BOB"
DEFAULT_LOCALE = "es-BO"
DEFAULT_TIMEZONE = "America/La_Paz"


@dataclass(frozen=True)
class Currency:
    code: str
    name: str
    decimals: int


@dataclass(frozen=True)
class Country:
    code: str
    name: str
    currency: str
    locale: str
    # La primera es la que se sugiere.
    timezones: tuple[str, ...]
    phone_prefix: str
    tax_id_label: str

    @property
    def default_timezone(self) -> str:
        return self.timezones[0]

    @property
    def currencies(self) -> tuple[str, ...]:
        """Las que puede elegir un negocio de este país: la suya y el dólar."""
        return (self.currency,) if self.currency == "USD" else (self.currency, "USD")


CURRENCIES: dict[str, Currency] = {
    c.code: c
    for c in (
        Currency("BOB", "Boliviano", 2),
        Currency("PEN", "Sol", 2),
        Currency("CLP", "Peso chileno", 0),
        Currency("ARS", "Peso argentino", 2),
        Currency("PYG", "Guaraní", 0),
        Currency("COP", "Peso colombiano", 2),
        Currency("MXN", "Peso mexicano", 2),
        Currency("BRL", "Real", 2),
        Currency("USD", "Dólar estadounidense", 2),
    )
}

COUNTRIES: dict[str, Country] = {
    c.code: c
    for c in (
        Country("BO", "Bolivia", "BOB", "es-BO", ("America/La_Paz",), "591", "NIT"),
        Country("PE", "Perú", "PEN", "es-PE", ("America/Lima",), "51", "RUC"),
        Country(
            "CL", "Chile", "CLP", "es-CL", ("America/Santiago", "America/Punta_Arenas", "Pacific/Easter"), "56", "RUT"
        ),
        Country(
            "AR",
            "Argentina",
            "ARS",
            "es-AR",
            ("America/Argentina/Buenos_Aires", "America/Argentina/Cordoba", "America/Argentina/Mendoza"),
            "54",
            "CUIT",
        ),
        Country("PY", "Paraguay", "PYG", "es-PY", ("America/Asuncion",), "595", "RUC"),
        Country("CO", "Colombia", "COP", "es-CO", ("America/Bogota",), "57", "NIT"),
        Country("EC", "Ecuador", "USD", "es-EC", ("America/Guayaquil", "Pacific/Galapagos"), "593", "RUC"),
        Country(
            "MX",
            "México",
            "MXN",
            "es-MX",
            (
                "America/Mexico_City",
                "America/Monterrey",
                "America/Merida",
                "America/Cancun",
                "America/Chihuahua",
                "America/Hermosillo",
                "America/Mazatlan",
                "America/Tijuana",
            ),
            "52",
            "RFC",
        ),
        Country(
            "BR",
            "Brasil",
            "BRL",
            "pt-BR",
            (
                "America/Sao_Paulo",
                "America/Bahia",
                "America/Fortaleza",
                "America/Recife",
                "America/Belem",
                "America/Manaus",
                "America/Cuiaba",
                "America/Campo_Grande",
                "America/Porto_Velho",
                "America/Boa_Vista",
                "America/Rio_Branco",
                "America/Noronha",
            ),
            "55",
            "CNPJ",
        ),
    )
}


@dataclass(frozen=True)
class StoreLocale:
    country: str
    currency: str
    locale: str
    timezone: str


def country_of(code: str | None) -> Country:
    """El país del negocio; uno desconocido (no debería pasar) se trata como Bolivia."""
    return COUNTRIES.get((code or "").upper(), COUNTRIES[DEFAULT_COUNTRY])


def currency_decimals(code: str | None) -> int:
    currency = CURRENCIES.get((code or "").upper())
    return currency.decimals if currency else 2


def _known_zone(name: str) -> bool:
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return False
    return True


def resolve_store_locale(country: str, currency: str | None = None, timezone: str | None = None) -> StoreLocale:
    """País, moneda y zona válidos juntos; lo que falta sale del país. Si no, ValueError
    con el motivo para mostrar."""
    code = (country or "").strip().upper()
    if code not in COUNTRIES:
        raise ValueError("País no disponible")
    chosen = COUNTRIES[code]
    money = (currency or chosen.currency).strip().upper()
    if money not in chosen.currencies:
        allowed = " o ".join(chosen.currencies)
        raise ValueError(f"La moneda de un negocio en {chosen.name} tiene que ser {allowed}")
    zone = (timezone or chosen.default_timezone).strip()
    if zone not in chosen.timezones or not _known_zone(zone):
        raise ValueError(f"Zona horaria no disponible para {chosen.name}")
    return StoreLocale(country=code, currency=money, locale=chosen.locale, timezone=zone)


def store_locale_fields(store: object | None) -> dict[str, str | int]:
    """Lo que la sesión, el catálogo y el móvil necesitan para formatear (con los valores
    de Bolivia si falta la tienda)."""
    country = country_of(getattr(store, "country", None))
    currency = getattr(store, "currency", None) or DEFAULT_CURRENCY
    return {
        "country": country.code,
        "currency": currency,
        "locale": getattr(store, "locale", None) or country.locale,
        "timezone": getattr(store, "timezone", None) or DEFAULT_TIMEZONE,
        "currency_decimals": currency_decimals(currency),
        "phone_prefix": country.phone_prefix,
        "tax_id_label": country.tax_id_label,
    }
