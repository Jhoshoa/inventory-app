"""Promociones (docs/planes-v2/PLAN.md §3.4).

Precio al mes rebajado, con inicio y fin, para todo un plan o para tiendas elegidas.
Vence sola: se calcula con la fecha, no depende de un proceso nocturno.

Precio que paga una tienda, de mayor a menor prioridad:
  1. sin cobro → nada;  2. precio especial;  3. promoción vigente;  4. precio del plan.
Si varias promociones aplican a la vez (del plan y de la tienda), gana la más barata.
"""

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from uuid import UUID, uuid4

from src.domain.entities.plan import (
    LINE_PROMOTION,
    Plan,
    PriceLine,
    addon_lines,
    extra_branch_line,
    lines_total,
    money,
    plan_lines,
)

CENTS = Decimal("0.01")

SOURCE_EXEMPT = "exempt"
SOURCE_CUSTOM = "custom"
SOURCE_PROMOTION = "promotion"
SOURCE_PLAN = "plan"

STATUS_SCHEDULED = "scheduled"
STATUS_ACTIVE = "active"
STATUS_ENDED = "ended"


@dataclass(frozen=True)
class Promotion:
    name: str
    plan_code: str
    monthly_price: Decimal
    starts_at: datetime
    ends_at: datetime
    reason: str
    created_by_email: str
    created_at: datetime
    # Vacío: todo el plan. Con tiendas: solo esas (y solo mientras estén en el plan).
    store_ids: frozenset[UUID] = field(default_factory=frozenset)
    ended_at: datetime | None = None
    ended_by_email: str | None = None
    end_reason: str | None = None
    id: UUID = field(default_factory=uuid4)

    @property
    def for_stores(self) -> bool:
        return bool(self.store_ids)

    @property
    def last_moment(self) -> datetime:
        """Hasta cuándo vale: su fin, o antes si se terminó a mano."""
        return min(self.ends_at, self.ended_at) if self.ended_at else self.ends_at

    def status(self, at: datetime) -> str:
        if at > self.last_moment or (self.ended_at is not None and self.ended_at <= self.starts_at):
            return STATUS_ENDED
        return STATUS_SCHEDULED if at < self.starts_at else STATUS_ACTIVE

    def is_active(self, at: datetime) -> bool:
        return self.starts_at <= at <= self.last_moment and (self.ended_at is None or at < self.ended_at)

    def applies_to(self, store, at: datetime) -> bool:
        if store.plan_code != self.plan_code or not self.is_active(at):
            return False
        return not self.store_ids or store.id in self.store_ids


def best_promotion(store, promotions, at: datetime) -> Promotion | None:
    """La más barata de las que aplican; a igual precio, la de tiendas elegidas."""
    candidates = [p for p in promotions if p.applies_to(store, at)]
    if not candidates:
        return None
    return min(candidates, key=lambda p: (p.monthly_price, not p.for_stores, p.ends_at))


@dataclass(frozen=True)
class PriceQuote:
    amount: Decimal | None
    source: str
    promotion: Promotion | None = None
    # Fase 5a: el detalle del monto (plan o promoción, sucursales extra, precio especial).
    lines: tuple[PriceLine, ...] = ()


def quote_price(
    store, plan: Plan | None, promotions=(), at: datetime | None = None, active_branches: int = 1, addons=()
) -> PriceQuote:
    """Lo que paga la tienda al mes en ese momento y por qué (§3.4), en líneas (Fase 5a).

    La promoción reemplaza el precio del plan; las sucursales extra se suman igual (con 1
    sucursal, como todas las tiendas de hoy, el monto es el mismo de antes)."""
    if store.billing_exempt:
        return PriceQuote(None, SOURCE_EXEMPT)
    if store.custom_price is not None:
        lines = tuple(plan_lines(store, plan, active_branches, addons))
        return PriceQuote(lines_total(list(lines)), SOURCE_CUSTOM, lines=lines)
    promotion = best_promotion(store, promotions, at) if at is not None else None
    if promotion is not None:
        price = money(promotion.monthly_price)
        lines = [PriceLine(LINE_PROMOTION, f"Promoción {promotion.name}", 1, price, price)]
        extra = extra_branch_line(plan, active_branches)
        if extra is not None:
            lines.append(extra)
        lines.extend(addon_lines(plan, addons))
        return PriceQuote(lines_total(lines), SOURCE_PROMOTION, promotion, tuple(lines))
    lines = tuple(plan_lines(store, plan, active_branches, addons))
    return PriceQuote(lines_total(list(lines)), SOURCE_PLAN, lines=lines)


@dataclass(frozen=True)
class SuggestedAmount:
    total: Decimal | None
    promo_months: int
    regular_months: int
    promo_price: Decimal | None
    regular_price: Decimal | None
    promotion: Promotion | None


def suggest_amount(
    store,
    plan: Plan | None,
    promotions,
    month_starts: list[datetime],
    paid_at: datetime,
    active_branches: int = 1,
    addons=(),
) -> SuggestedAmount:
    """Monto sugerido mes por mes: la promoción solo cuenta en los meses que empiezan
    mientras está vigente (3 meses con 1 de promo = 1 × promo + 2 × normal). Un mes ya
    empezado se mira en el momento del pago: si hoy hay promo, el mes en curso la tiene."""
    regular = quote_price(store, plan, active_branches=active_branches, addons=addons).amount
    total = Decimal("0.00")
    promo_months = 0
    promo_price = None
    used = None
    for start in month_starts:
        quote = quote_price(store, plan, promotions, max(start, paid_at), active_branches, addons)
        if quote.amount is None:
            return SuggestedAmount(None, 0, len(month_starts), None, regular, None)
        total += quote.amount
        if quote.source == SOURCE_PROMOTION:
            promo_months += 1
            promo_price = quote.amount if promo_price is None else promo_price
            used = used or quote.promotion
    return SuggestedAmount(
        total=total.quantize(CENTS),
        promo_months=promo_months,
        regular_months=len(month_starts) - promo_months,
        promo_price=promo_price,
        regular_price=regular,
        promotion=used,
    )


class PriceBook(dict):
    """Planes vigentes por código (como antes) más las promociones que pueden aplicar."""

    def __init__(self, plans: dict[str, Plan], promotions: list[Promotion] | None = None):
        super().__init__(plans)
        self.promotions: list[Promotion] = list(promotions or [])
