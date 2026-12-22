from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID, uuid4

REQUEST_OPEN = "open"
REQUEST_PAID = "paid"
REQUEST_DISMISSED = "dismissed"


@dataclass
class PaymentRequest:
    """El dueno toco "Pagar ahora" (PLAN.md §6.4). Una abierta por tienda; se
    cierra sola al registrar el pago, o el personal la descarta con nota."""

    store_id: UUID
    requested_by: UUID | None
    requested_by_email: str
    id: UUID = field(default_factory=uuid4)
    requested_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    status: str = REQUEST_OPEN
    closed_by: UUID | None = None
    closed_at: datetime | None = None
    note: str | None = None
    payment_id: UUID | None = None
