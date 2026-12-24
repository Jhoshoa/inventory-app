from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID, uuid4

PAYMENT_CONFIRMED = "confirmed"
PAYMENT_VOIDED = "voided"
PAYMENT_METHODS = ("qr", "transfer", "cash", "other")


@dataclass
class BillingPayment:
    """Un pago confirmado de la suscripcion. La referencia (n.o de transferencia,
    id de la pasarela) es unica por tienda: registrar el mismo pago dos veces no
    hace nada la segunda vez (PLAN.md §8)."""

    id: UUID
    store_id: UUID
    reference: str
    amount: Decimal
    currency: str
    months: int
    paid_at: datetime
    recorded_by: UUID | None
    recorded_by_email: str
    created_at: datetime | None = None
    # qr | transfer | cash | other (lo elige quien registra).
    method: str | None = None
    # Nota interna del personal (p. ej. por que el monto no coincide). El dueno no la ve.
    internal_note: str | None = None
    status: str = PAYMENT_CONFIRMED
    # Como estaba la tienda antes del pago, para poder anularlo (PLAN.md §6.5).
    previous_next_billing_date: datetime | None = None
    previous_state: dict | None = None
    voided_at: datetime | None = None
    voided_by: UUID | None = None
    voided_by_email: str | None = None
    void_reason: str | None = None
    # Fase 5b: entra en el saldo de la cuenta de cobro (los pagos de antes, no).
    in_ledger: bool = False

    @property
    def is_voided(self) -> bool:
        return self.status == PAYMENT_VOIDED

    @staticmethod
    def create(
        *,
        store_id: UUID,
        reference: str,
        amount: Decimal,
        currency: str,
        months: int,
        paid_at: datetime,
        recorded_by: UUID | None,
        recorded_by_email: str,
        method: str | None = None,
        internal_note: str | None = None,
        previous_next_billing_date: datetime | None = None,
        previous_state: dict | None = None,
    ) -> "BillingPayment":
        return BillingPayment(
            id=uuid4(),
            store_id=store_id,
            reference=reference,
            amount=amount,
            currency=currency,
            months=months,
            paid_at=paid_at,
            recorded_by=recorded_by,
            recorded_by_email=recorded_by_email,
            created_at=datetime.now(UTC),
            method=method,
            internal_note=internal_note,
            previous_next_billing_date=previous_next_billing_date,
            previous_state=previous_state,
        )
