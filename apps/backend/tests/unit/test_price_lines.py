"""Fase 5a (plan de sucursales §14.12.3): el precio del mes en líneas, una sola cuenta."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest

from src.domain.entities.plan import Plan, effective_price, extra_branches, plan_lines
from src.domain.entities.promotion import Promotion, quote_price

NOW = datetime(2026, 12, 24, 15, tzinfo=UTC)
STANDARD = Plan(code="standard", name="Estándar", monthly_price=Decimal("40"))
MULTI = Plan(
    code="multi_branch", name="Multi-sucursal", monthly_price=Decimal("60"), extra_branch_price=Decimal("15"),
    branches_max=5,
)


def _store(**extra):
    base = {"billing_exempt": False, "custom_price": None, "plan_code": "multi_branch", "id": None}
    return SimpleNamespace(**{**base, **extra})


def _view(lines):
    return [(line.concept, line.quantity, str(line.unit_price), str(line.amount)) for line in lines]


@pytest.mark.parametrize(
    "active, expected_total, expected_extra",
    [(1, "60.00", None), (2, "75.00", (1, "15.00")), (3, "90.00", (2, "30.00")), (6, "135.00", (5, "75.00"))],
)
def test_extra_branches_add_one_line(active, expected_total, expected_extra):
    lines = plan_lines(_store(), MULTI, active)
    assert sum(line.amount for line in lines) == Decimal(expected_total)
    extras = [line for line in lines if line.kind == "extra_branches"]
    assert [(e.quantity, str(e.amount)) for e in extras] == ([expected_extra] if expected_extra else [])


def test_a_store_with_one_branch_pays_exactly_the_plan():
    assert _view(plan_lines(_store(plan_code="standard"), STANDARD, 1)) == [("Plan Estándar", 1, "40.00", "40.00")]
    assert effective_price(_store(), STANDARD) == Decimal("40.00")


def test_branches_included_in_the_plan_are_not_charged():
    plan = Plan(code="pro", name="Pro", monthly_price=Decimal("80"), extra_branch_price=Decimal("15"), branches_included=2)
    assert extra_branches(plan, 2) == 0
    assert _view(plan_lines(_store(), plan, 3))[-1] == ("Sucursales extra", 1, "15.00", "15.00")


def test_a_plan_without_extra_price_charges_no_extras():
    assert _view(plan_lines(_store(plan_code="standard"), STANDARD, 3)) == [("Plan Estándar", 1, "40.00", "40.00")]


def test_cents_are_rounded_half_up_per_line():
    plan = Plan(code="x", name="X", monthly_price=Decimal("39.995"), extra_branch_price=Decimal("12.345"))
    lines = plan_lines(_store(), plan, 3)
    assert _view(lines) == [("Plan X", 1, "40.00", "40.00"), ("Sucursales extra", 2, "12.35", "24.70")]
    assert effective_price(_store(), plan, extra_branches=2) == Decimal("64.70")


def test_special_price_replaces_everything_and_exempt_pays_nothing():
    # Hoy el precio especial reemplaza todo (D-B13 llega con 5b).
    assert _view(plan_lines(_store(custom_price=Decimal("50")), MULTI, 3)) == [("Precio especial", 1, "50.00", "50.00")]
    assert plan_lines(_store(billing_exempt=True), MULTI, 3) == []
    assert quote_price(_store(billing_exempt=True), MULTI, active_branches=3).amount is None


def test_a_promotion_replaces_the_plan_and_extras_still_add():
    promo = Promotion(
        name="Lanzamiento", plan_code="multi_branch", monthly_price=Decimal("45"), starts_at=NOW - timedelta(days=1),
        ends_at=NOW + timedelta(days=30), reason="lanzamiento", created_by_email="admin@x", created_at=NOW,
    )
    quote = quote_price(_store(), MULTI, [promo], NOW, active_branches=2)
    assert quote.source == "promotion"
    assert _view(quote.lines) == [("Promoción Lanzamiento", 1, "45.00", "45.00"), ("Sucursales extra", 1, "15.00", "15.00")]
    assert quote.amount == Decimal("60.00")
