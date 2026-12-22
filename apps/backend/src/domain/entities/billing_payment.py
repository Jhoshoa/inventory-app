from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID, uuid4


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
        )
