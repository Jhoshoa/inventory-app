"""Montos según la moneda del negocio (plan Internacional I3, D-I6).

La base guarda todo en Numeric(12, 2). Una moneda sin centavos (CLP, PYG) no admite
decimales: se rechaza con 422 en vez de guardar un monto que nadie puede pagar.
"""

from decimal import Decimal

from src.application.exceptions import InvalidAmountError
from src.domain.entities.countries import currency_decimals


def amount_fits_currency(amount: Decimal, currency: str | None) -> bool:
    """True si el monto no tiene más decimales de los que usa la moneda."""
    decimals = currency_decimals(currency)
    return amount == amount.quantize(Decimal(1).scaleb(-decimals))


def ensure_currency_amount(amount: Decimal | None, currency: str | None, label: str) -> None:
    """422 si `amount` tiene centavos y la moneda no los usa. None pasa (campo no enviado)."""
    if amount is None or amount_fits_currency(amount, currency):
        return
    if currency_decimals(currency) == 0:
        raise InvalidAmountError(f"{label}: esta moneda no usa centavos", {"field": label})
    raise InvalidAmountError(f"{label}: máximo {currency_decimals(currency)} decimales", {"field": label})
