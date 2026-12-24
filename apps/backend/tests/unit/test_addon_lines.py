"""Fase 5d: líneas de complementos y cuáles filas se cobran."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

from src.domain.entities.features import StoreFeature, charged_addons
from src.domain.entities.plan import Addon, Plan, addon_lines

NOW = datetime(2026, 12, 24, 15, tzinfo=UTC)


def _plan(features=()):
    return Plan(code="standard", name="Estándar", monthly_price=Decimal("40.00"), features=list(features))


def _row(**kw):
    base = {"store_id": uuid4(), "feature": "consolidated_reports", "enabled": True, "charged": True}
    return StoreFeature(**{**base, **kw})


def test_addon_lines_skip_what_the_plan_includes():
    addons = (Addon("transfers", "Transferencias", Decimal("10")), Addon("consolidated_reports", "Reportes", Decimal("15.5")))
    lines = addon_lines(_plan(["transfers"]), addons)
    assert [(ln.concept, ln.amount) for ln in lines] == [("Complemento Reportes", Decimal("15.50"))]


def test_only_marked_enabled_current_priced_rows_are_charged():
    prices = {"consolidated_reports": Decimal("20")}
    assert len(charged_addons([_row()], prices, NOW)) == 1
    assert charged_addons([_row(charged=False, expires_at=NOW + timedelta(days=5))], prices, NOW) == ()
    assert charged_addons([_row(enabled=False)], prices, NOW) == ()
    assert charged_addons([_row(expires_at=NOW - timedelta(seconds=1))], prices, NOW) == ()
    assert charged_addons([_row()], {}, NOW) == ()
    assert charged_addons([_row(feature="unknown")], {"unknown": Decimal("1")}, NOW) == ()
