"""Cuenta de cobro (Fase 5b, plan de sucursales §14.12.4 y §14.12.5).

- **Cargo:** lo que se debe por un mes pagado (`period`) o por un ajuste (`adjustment`, por
  ejemplo la diferencia proporcional de un cambio de plan). Guarda sus líneas tal cual: si
  mañana cambia el precio de un plan, un cargo viejo se sigue entendiendo.
- **Saldo:** lo pagado (pagos de la cuenta, `in_ledger`) menos lo cargado. Positivo = a
  favor; negativo = debe.
- **Qué cargo está pagado:** los pagos cubren los cargos del más viejo al más nuevo (FIFO).
  Se calcula al leer; no hace falta guardar asignaciones porque el saldo es una suma.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

from src.domain.entities.plan import CENTS, PriceLine

BILLING_TZ = ZoneInfo("America/La_Paz")

CHARGE_PERIOD = "period"
CHARGE_ADJUSTMENT = "adjustment"
CHARGE_ACTIVE = "active"
CHARGE_VOID = "void"

LINE_PRORATION = "proration"
LINE_MANUAL = "manual"

ZERO = Decimal("0.00")


@dataclass
class BillingCharge:
    id: UUID
    store_id: UUID
    kind: str
    concept: str
    amount: Decimal
    created_by_email: str
    created_at: datetime
    lines: tuple[PriceLine, ...] = ()
    period_start: datetime | None = None
    period_end: datetime | None = None
    status: str = CHARGE_ACTIVE
    source_payment_id: UUID | None = None
    idempotency_key: str | None = None
    note: str | None = None
    voided_at: datetime | None = None
    void_reason: str | None = None

    @property
    def is_active(self) -> bool:
        return self.status == CHARGE_ACTIVE

    @staticmethod
    def create(
        *,
        store_id: UUID,
        kind: str,
        concept: str,
        lines: tuple[PriceLine, ...],
        created_by_email: str,
        period_start: datetime | None = None,
        period_end: datetime | None = None,
        source_payment_id: UUID | None = None,
        idempotency_key: str | None = None,
        note: str | None = None,
        now: datetime | None = None,
    ) -> BillingCharge:
        amount = sum((line.amount for line in lines), ZERO).quantize(CENTS)
        if amount <= 0:
            raise ValueError("Un cargo tiene que ser mayor a cero")
        return BillingCharge(
            id=uuid.uuid4(),
            store_id=store_id,
            kind=kind,
            concept=concept,
            amount=amount,
            created_by_email=created_by_email,
            created_at=now or datetime.now(UTC),
            lines=lines,
            period_start=period_start,
            period_end=period_end,
            source_payment_id=source_payment_id,
            idempotency_key=idempotency_key,
            note=note,
        )


def billing_day(moment: datetime) -> date:
    """El día de Bolivia de un momento (la hora no cambia la cuenta)."""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return moment.astimezone(BILLING_TZ).date()


@dataclass(frozen=True)
class Proration:
    """La cuenta proporcional (regla de tres por días), con todo a la vista."""

    monthly_difference: Decimal
    days_left: int
    period_days: int
    amount: Decimal
    period_start: date
    period_end: date

    @property
    def explanation(self) -> str:
        amount = f"{self.monthly_difference:.2f}".replace(".", ",")
        return f"Bs {amount} × {self.days_left} ÷ {self.period_days} días"


def prorate(monthly_difference: Decimal, change_at: datetime, period_start: datetime, period_end: datetime) -> Proration:
    """`diferencia mensual × días que faltan ÷ días del período`.

    - Días del período: los reales, del día de cobro al siguiente (28 a 31).
    - Días que faltan: desde el día del cambio, **incluido**, hasta la próxima fecha de cobro,
      **sin incluir**, en días de Bolivia.
    - Redondeo a 0,01 *half up* una sola vez, al final.
    """
    start, end, today = billing_day(period_start), billing_day(period_end), billing_day(change_at)
    period_days = (end - start).days
    if period_days <= 0:
        raise ValueError("El período no tiene días")
    days_left = max(0, min(period_days, (end - today).days))
    amount = (Decimal(monthly_difference) * days_left / period_days).quantize(CENTS, rounding=ROUND_HALF_UP)
    return Proration(Decimal(monthly_difference).quantize(CENTS), days_left, period_days, amount, start, end)


@dataclass(frozen=True)
class LedgerPayment:
    amount: Decimal
    paid_at: datetime


@dataclass
class ChargeState:
    charge: BillingCharge
    paid: Decimal
    remaining: Decimal

    @property
    def is_paid(self) -> bool:
        return self.remaining <= 0


@dataclass
class Ledger:
    charged: Decimal
    paid: Decimal
    charges: list[ChargeState] = field(default_factory=list)

    @property
    def balance(self) -> Decimal:
        """Positivo: saldo a favor. Negativo: debe."""
        return (self.paid - self.charged).quantize(CENTS)

    @property
    def pending(self) -> list[ChargeState]:
        return [state for state in self.charges if not state.is_paid]

    @property
    def owed(self) -> Decimal:
        return max(ZERO, -self.balance)

    @property
    def credit(self) -> Decimal:
        return max(ZERO, self.balance)


def build_ledger(charges: list[BillingCharge], payments: list[LedgerPayment]) -> Ledger:
    """Los pagos cubren los cargos activos del más viejo al más nuevo."""
    active = sorted((c for c in charges if c.is_active), key=lambda c: (c.created_at, c.period_start or c.created_at))
    paid_total = sum((p.amount for p in payments), ZERO).quantize(CENTS)
    left = paid_total
    states: list[ChargeState] = []
    for charge in active:
        covered = min(left, charge.amount)
        left -= covered
        states.append(ChargeState(charge, covered.quantize(CENTS), (charge.amount - covered).quantize(CENTS)))
    charged = sum((c.amount for c in active), ZERO).quantize(CENTS)
    return Ledger(charged=charged, paid=paid_total, charges=states)
