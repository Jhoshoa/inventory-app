"""Cuenta de cobro (Fase 5b, plan de sucursales §14.12.4 y §14.12.5).

Todo lo que arma o lee cargos pasa por aquí, con la misma cuenta de precio que la pantalla
(`quote_price`, en líneas): el número que el admin ve antes de confirmar es el que se guarda.
"""

from __future__ import annotations

import copy
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.domain.entities.billing_charge import (
    CHARGE_ADJUSTMENT,
    CHARGE_PERIOD,
    LINE_MANUAL,
    LINE_PRORATION,
    BillingCharge,
    Ledger,
    Proration,
    billing_day,
    build_ledger,
    prorate,
)
from src.domain.entities.plan import CENTS, PriceLine, money
from src.domain.entities.promotion import PriceQuote, quote_price
from src.domain.entities.store import Store
from src.application.use_cases.billing.activate_subscription import add_months
from src.domain.repositories.billing_charge_repository import IBillingChargeRepository

MAX_CHARGE = Decimal("100000")


class PriceQuoter:
    """Lo que paga una tienda en un momento, en líneas. Lee planes y promociones una vez."""

    def __init__(self, plan_repo, promo_repo=None, branch_repo=None, addon_repo=None):
        self._plans = plan_repo
        self._promos = promo_repo
        self._branches = branch_repo
        self._addons = addon_repo
        self._book = None
        self._active: dict[UUID, int] = {}

    async def active_branches(self, store_id: UUID) -> int:
        if store_id not in self._active:
            count = await self._branches.count_active(store_id) if self._branches is not None else 1
            self._active[store_id] = max(1, count)
        return self._active[store_id]

    async def quote(self, store: Store, at: datetime, plan_code: str | None = None) -> PriceQuote | None:
        from src.application.use_cases.platform.stores import load_plans

        if self._plans is None:
            return None
        if self._book is None:
            self._book = await load_plans(self._plans, self._promos, min(at, datetime.now(UTC)))
        plan = self._book.get(plan_code or store.plan_code)
        if plan is None:
            return None
        if plan_code and plan_code != store.plan_code:
            # Con otro plan se mira como si ya lo tuviera: la promoción de su plan de hoy no vale
            # para el plan nuevo.
            store = copy.copy(store)
            store.plan_code = plan_code
        addons = await self._addons.charged(store.id, at) if self._addons is not None else ()
        return quote_price(store, plan, self._book.promotions, at, await self.active_branches(store.id), addons)

    def plan(self, code: str):
        return self._book.get(code) if self._book is not None else None


def _day(moment: datetime) -> str:
    return billing_day(moment).strftime("%d/%m/%Y")


async def period_charges(
    store: Store, *, start: datetime, months: int, paid_at: datetime, quoter: PriceQuoter, by_email: str
) -> list[BillingCharge] | None:
    """Un cargo por mes pagado, con sus líneas del momento. None si no se puede armar alguno
    (tienda exenta o sin plan): entonces el pago no entra en la cuenta."""
    charges = []
    for i in range(months):
        begin, end = add_months(start, i), add_months(start, i + 1)
        quote = await quoter.quote(store, max(begin, paid_at))
        if quote is None or not quote.lines or quote.amount is None or quote.amount <= 0:
            return None
        charges.append(
            BillingCharge.create(
                store_id=store.id,
                kind=CHARGE_PERIOD,
                concept=f"Mes del {_day(begin)} al {_day(end)}",
                lines=quote.lines,
                created_by_email=by_email,
                period_start=begin,
                period_end=end,
            )
        )
    return charges


async def store_ledger(charge_repo: IBillingChargeRepository, store_id: UUID) -> Ledger:
    charges = await charge_repo.list_by_store(store_id, limit=500)
    return build_ledger(charges, await charge_repo.ledger_payments(store_id))


# --- Cambios a mitad de período --------------------------------------------------------

MODE_NEXT_PERIOD = "next_period"
MODE_PRORATED = "prorated"
MODE_TRIAL = "trial"
CHANGE_MODES = (MODE_NEXT_PERIOD, MODE_PRORATED, MODE_TRIAL)


def current_period(store: Store, at: datetime) -> tuple[datetime, datetime] | None:
    """El período pagado en curso, o None si no hay uno (prueba, sin fecha, vencido)."""
    if store.billing_exempt or store.subscription_status not in ("active", "past_due"):
        return None
    end = store.next_billing_date
    if end is None or billing_day(end) <= billing_day(at):
        return None
    return add_months(end, -1), end


@dataclass
class ChangePreview:
    current_amount: Decimal | None
    new_amount: Decimal | None
    current_lines: tuple[PriceLine, ...]
    new_lines: tuple[PriceLine, ...]
    proration: Proration | None
    # Por qué no se puede prorratear (si no se puede).
    prorate_blocked: str | None
    next_billing_date: datetime | None


async def preview_plan_change(store: Store, new_plan_code: str, quoter: PriceQuoter, at: datetime) -> ChangePreview:
    current = await quoter.quote(store, at)
    new = await quoter.quote(store, at, plan_code=new_plan_code)
    if new is None:
        raise NotFoundError("Plan no encontrado")
    proration = None
    blocked = None
    period = current_period(store, at)
    if store.custom_price is not None:
        blocked = "La tienda tiene precio especial: el plan no cambia lo que paga"
    elif period is None:
        blocked = "No hay un período pagado en curso (prueba, exenta o vencida): el precio nuevo empieza con el próximo cobro"
    elif current is None or current.amount is None or new.amount is None:
        blocked = "No se pudo calcular el precio"
    elif new.amount <= current.amount:
        blocked = "El plan nuevo no cuesta más: vale desde el próximo período y no se devuelve dinero"
    else:
        proration = prorate(new.amount - current.amount, at, *period)
        if proration.amount <= 0:
            blocked = "No quedan días en el período"
            proration = None
    return ChangePreview(
        current_amount=current.amount if current else None,
        new_amount=new.amount,
        current_lines=current.lines if current else (),
        new_lines=new.lines,
        proration=proration,
        prorate_blocked=blocked,
        next_billing_date=store.next_billing_date,
    )


def proration_charge(store: Store, proration: Proration, concept: str, by_email: str, key: str | None) -> BillingCharge:
    line = PriceLine(
        LINE_PRORATION,
        f"{concept} · {proration.explanation}",
        1,
        proration.amount,
        proration.amount,
    )
    return BillingCharge.create(
        store_id=store.id,
        kind=CHARGE_ADJUSTMENT,
        concept=concept,
        lines=(line,),
        created_by_email=by_email,
        period_start=datetime.combine(proration.period_start, datetime.min.time(), UTC),
        period_end=datetime.combine(proration.period_end, datetime.min.time(), UTC),
        idempotency_key=key,
    )


# --- Cargos a mano (un ajuste, o la parte proporcional de algo que se suma) --------------


@dataclass
class CreateChargeInput:
    store_id: UUID
    concept: str
    reason: str
    by_email: str
    idempotency_key: str
    # Uno de los dos: un monto fijo, o un monto mensual que se cobra por los días que faltan.
    amount: Decimal | None = None
    monthly_amount: Decimal | None = None


@dataclass
class ChargeQuote:
    amount: Decimal
    proration: Proration | None


def quote_charge(store: Store, amount: Decimal | None, monthly_amount: Decimal | None, at: datetime) -> ChargeQuote:
    if (amount is None) == (monthly_amount is None):
        raise ApplicationError("Indica un monto fijo o un monto mensual proporcional")
    if store.billing_exempt:
        raise ConflictError("La tienda está exenta de cobro")
    if amount is not None:
        value = money(amount)
        if not Decimal("0.01") <= value <= MAX_CHARGE:
            raise ApplicationError("El monto debe estar entre Bs 0,01 y Bs 100.000")
        return ChargeQuote(value, None)
    period = current_period(store, at)
    if period is None:
        raise ConflictError("No hay un período pagado en curso: no hay días que prorratear")
    monthly = money(monthly_amount)
    if not Decimal("0.01") <= monthly <= MAX_CHARGE:
        raise ApplicationError("El monto mensual debe estar entre Bs 0,01 y Bs 100.000")
    proration = prorate(monthly, at, *period)
    if proration.amount <= 0:
        raise ConflictError("No quedan días en el período")
    return ChargeQuote(proration.amount, proration)


class CreateChargeUseCase:
    def __init__(self, store_repo, charge_repo: IBillingChargeRepository):
        self._stores = store_repo
        self._charges = charge_repo

    async def execute(self, data: CreateChargeInput, at: datetime | None = None) -> tuple[BillingCharge, bool]:
        at = at or datetime.now(UTC)
        concept = data.concept.strip()
        if not 3 <= len(concept) <= 120:
            raise ApplicationError("El concepto debe tener entre 3 y 120 letras")
        store = await self._stores.get_by_id(data.store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")
        quote = quote_charge(store, data.amount, data.monthly_amount, at)
        if quote.proration is not None:
            charge = proration_charge(store, quote.proration, concept, data.by_email, data.idempotency_key)
        else:
            line = PriceLine(LINE_MANUAL, concept, 1, quote.amount, quote.amount)
            charge = BillingCharge.create(
                store_id=store.id,
                kind=CHARGE_ADJUSTMENT,
                concept=concept,
                lines=(line,),
                created_by_email=data.by_email,
                idempotency_key=data.idempotency_key,
            )
        charge.note = data.reason.strip()
        if not await self._charges.add_if_new(charge):
            existing = [c for c in await self._charges.list_by_store(store.id) if c.idempotency_key == data.idempotency_key]
            if existing:
                return existing[0], False
            raise ConflictError("No se pudo guardar el cargo")
        return charge, True


class VoidChargeUseCase:
    def __init__(self, charge_repo: IBillingChargeRepository):
        self._charges = charge_repo

    async def execute(self, charge_id: UUID, reason: str, at: datetime | None = None) -> BillingCharge:
        if len(reason.strip()) < 3:
            raise ApplicationError("Indica el motivo")
        charge = await self._charges.get(charge_id)
        if charge is None:
            raise NotFoundError("Cargo no encontrado")
        if charge.kind == CHARGE_PERIOD:
            raise ConflictError("El cargo de un mes se anula anulando su pago")
        if not charge.is_active:
            raise ConflictError("Ese cargo ya está anulado")
        await self._charges.void(charge_id, reason=reason.strip(), at=at or datetime.now(UTC))
        return charge


def suggested_with_balance(suggested: Decimal | None, ledger: Ledger | None) -> Decimal | None:
    """El pago sugerido suma lo que se debe y descuenta el saldo a favor (nunca menos de 0)."""
    if suggested is None or ledger is None:
        return suggested
    return max(Decimal("0.00"), suggested - ledger.balance).quantize(CENTS)
