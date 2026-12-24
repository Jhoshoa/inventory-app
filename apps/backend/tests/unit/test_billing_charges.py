"""Fase 5b: la cuenta proporcional y el saldo (plan de sucursales §14.12.5).

Los ejemplos son los del plan: período del 15/12 al 15/01 (31 días); un cambio el 25/12
deja 21 días."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest

from src.domain.entities.billing_charge import (
    CHARGE_ADJUSTMENT,
    BillingCharge,
    LedgerPayment,
    build_ledger,
    prorate,
)
from src.domain.entities.plan import PriceLine

BO = timedelta(hours=4)  # Bolivia = UTC-4


def bo(y, m, d, h=12):
    """Un momento del día de Bolivia (guardado en UTC)."""
    return datetime(y, m, d, h, tzinfo=UTC) + BO


@pytest.mark.parametrize(
    ("difference", "change", "start", "end", "days_left", "period_days", "amount"),
    [
        # Estándar → Multi-sucursal: (100 − 70) × 21 ÷ 31 = 20,3225…
        ("30", bo(2026, 12, 25), bo(2026, 12, 15), bo(2027, 1, 15), 21, 31, "20.32"),
        # Sumar una sucursal extra: 25 × 21 ÷ 31 = 16,9354…
        ("25", bo(2026, 12, 25), bo(2026, 12, 15), bo(2027, 1, 15), 21, 31, "16.94"),
        # Falta un día: 30 × 1 ÷ 31 = 0,9677…
        ("30", bo(2027, 1, 14), bo(2026, 12, 15), bo(2027, 1, 15), 1, 31, "0.97"),
        # El primer día del período: el mes entero.
        ("30", bo(2026, 12, 15), bo(2026, 12, 15), bo(2027, 1, 15), 31, 31, "30.00"),
        # Febrero de 28 días: 30 × 14 ÷ 28.
        ("30", bo(2027, 2, 14), bo(2027, 1, 31), bo(2027, 2, 28), 14, 28, "15.00"),
        # Año bisiesto: el 29/02 existe (del 29/01 al 29/02, 31 días): 30 × 15 ÷ 31 = 14,516…
        ("30", bo(2028, 2, 14), bo(2028, 1, 29), bo(2028, 2, 29), 15, 31, "14.52"),
    ],
)
def test_the_proportional_charge_follows_the_rule_of_three(difference, change, start, end, days_left, period_days, amount):
    result = prorate(Decimal(difference), change, start, end)
    assert (result.days_left, result.period_days, str(result.amount)) == (days_left, period_days, amount)


def test_the_bolivian_day_counts_not_the_utc_hour():
    # 23:30 del 24/12 en Bolivia ya es 25/12 en UTC: igual cuenta como el 24 (22 días).
    late = datetime(2026, 12, 25, 3, 30, tzinfo=UTC)
    assert prorate(Decimal("30"), late, bo(2026, 12, 15), bo(2027, 1, 15)).days_left == 22


def test_two_changes_the_same_day_add_their_rounded_lines():
    a = prorate(Decimal("30"), bo(2026, 12, 25), bo(2026, 12, 15), bo(2027, 1, 15)).amount
    b = prorate(Decimal("25"), bo(2026, 12, 25), bo(2026, 12, 15), bo(2027, 1, 15)).amount
    assert a + b == Decimal("37.26")


def test_the_explanation_shows_the_numbers():
    assert prorate(Decimal("25"), bo(2026, 12, 25), bo(2026, 12, 15), bo(2027, 1, 15)).explanation == "Bs 25,00 × 21 ÷ 31 días"


def _charge(amount: str, day: int) -> BillingCharge:
    line = PriceLine("manual", "x", 1, Decimal(amount), Decimal(amount))
    return BillingCharge.create(
        store_id=uuid4(), kind=CHARGE_ADJUSTMENT, concept="x", lines=(line,), created_by_email="a@b.c",
        now=datetime(2027, 1, day, tzinfo=UTC),
    )


def test_payments_cover_the_oldest_charges_first():
    charges = [_charge("20.32", 2), _charge("125.00", 1)]
    ledger = build_ledger(charges, [LedgerPayment(Decimal("130.00"), datetime(2027, 1, 3, tzinfo=UTC))])
    assert [(str(s.charge.amount), str(s.remaining)) for s in ledger.charges] == [("125.00", "0.00"), ("20.32", "15.32")]
    assert (ledger.balance, ledger.owed, ledger.credit) == (Decimal("-15.32"), Decimal("15.32"), Decimal("0.00"))
    assert [str(s.charge.amount) for s in ledger.pending] == ["20.32"]


def test_paying_more_leaves_credit_and_void_charges_do_not_count():
    voided = _charge("50.00", 1)
    voided.status = "void"
    ledger = build_ledger([voided, _charge("70.00", 2)], [LedgerPayment(Decimal("80.00"), datetime(2027, 1, 3, tzinfo=UTC))])
    assert (ledger.charged, ledger.credit, ledger.pending) == (Decimal("70.00"), Decimal("10.00"), [])


def test_a_charge_must_be_above_zero():
    with pytest.raises(ValueError):
        _charge("0.00", 1)
