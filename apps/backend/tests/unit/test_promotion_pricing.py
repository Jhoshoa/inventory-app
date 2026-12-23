"""Precio con promociones (Planes v2 §3.4): prioridad, vencimiento y monto mes por mes."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

from src.domain.entities.plan import Plan
from src.domain.entities.promotion import (
    SOURCE_CUSTOM,
    SOURCE_EXEMPT,
    SOURCE_PLAN,
    SOURCE_PROMOTION,
    STATUS_ACTIVE,
    STATUS_ENDED,
    STATUS_SCHEDULED,
    Promotion,
    quote_price,
    suggest_amount,
)

NOW = datetime(2027, 1, 10, 15, tzinfo=UTC)
PLAN = Plan(code="standard", name="Estándar", monthly_price=Decimal("70.00"), effective_from=NOW - timedelta(days=400))


@dataclass
class Store:
    id: UUID
    plan_code: str = "standard"
    billing_exempt: bool = False
    custom_price: Decimal | None = None


def promo(price, days=30, start=-1, stores=(), plan="standard", ended=None):
    return Promotion(
        name=f"Promo {price}", plan_code=plan, monthly_price=Decimal(price), starts_at=NOW + timedelta(days=start),
        ends_at=NOW + timedelta(days=days), reason="r", created_by_email="a@b", created_at=NOW,
        store_ids=frozenset(stores), ended_at=ended, id=uuid4(),
    )


def test_priority_exempt_custom_promotion_plan():
    store = Store(uuid4())
    plan_wide = promo("50")
    assert quote_price(Store(uuid4(), billing_exempt=True), PLAN, [plan_wide], NOW).source == SOURCE_EXEMPT
    custom = quote_price(Store(uuid4(), custom_price=Decimal("60")), PLAN, [promo("40")], NOW)
    assert (custom.amount, custom.source) == (Decimal("60.00"), SOURCE_CUSTOM)  # el acuerdo especial gana
    q = quote_price(store, PLAN, [plan_wide], NOW)
    assert (q.amount, q.source, q.promotion) == (Decimal("50.00"), SOURCE_PROMOTION, plan_wide)
    assert quote_price(store, PLAN, [], NOW).source == SOURCE_PLAN


def test_cheapest_wins_and_store_targeting():
    store, other = Store(uuid4()), Store(uuid4())
    plan_wide, for_store = promo("55"), promo("45", stores=[store.id])
    assert quote_price(store, PLAN, [plan_wide, for_store], NOW).amount == Decimal("45.00")
    assert quote_price(other, PLAN, [plan_wide, for_store], NOW).amount == Decimal("55.00")
    # Otra tienda de otro plan, o una tienda elegida que cambió de plan: no aplica.
    assert quote_price(Store(store.id, plan_code="multi_branch"), PLAN, [for_store], NOW).source == SOURCE_PLAN


def test_expires_by_date_and_by_ending_early():
    store = Store(uuid4())
    p = promo("50", days=5)
    assert quote_price(store, PLAN, [p], NOW + timedelta(days=6)).source == SOURCE_PLAN
    assert p.status(NOW) == STATUS_ACTIVE and p.status(NOW + timedelta(days=6)) == STATUS_ENDED
    ended = promo("50", ended=NOW - timedelta(hours=1))
    assert quote_price(store, PLAN, [ended], NOW).source == SOURCE_PLAN and ended.status(NOW) == STATUS_ENDED
    later = promo("50", start=3)
    assert later.status(NOW) == STATUS_SCHEDULED and quote_price(store, PLAN, [later], NOW).source == SOURCE_PLAN


def test_suggested_amount_month_by_month():
    store = Store(uuid4())
    p = promo("50", days=20)  # vale este mes, no los siguientes
    starts = [NOW + timedelta(days=30 * i) for i in range(3)]
    s = suggest_amount(store, PLAN, [p], starts, NOW)
    assert (s.total, s.promo_months, s.regular_months) == (Decimal("190.00"), 1, 2)  # 50 + 70 + 70
    # Mes ya empezado: cuenta la promo de hoy aunque el mes empezó antes que ella.
    overdue = suggest_amount(store, PLAN, [promo("50", start=0)], [NOW - timedelta(days=10)], NOW)
    assert overdue.total == Decimal("50.00")
    # Promo que empieza en dos meses: solo ese mes.
    future = suggest_amount(store, PLAN, [promo("50", start=45, days=80)], starts, NOW)
    assert (future.total, future.promo_months) == (Decimal("190.00"), 1)
