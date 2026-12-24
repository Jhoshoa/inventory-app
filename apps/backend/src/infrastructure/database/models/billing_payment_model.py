import uuid
from datetime import UTC, datetime

from sqlalchemy import JSON, Boolean, Column, DateTime, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint, false

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class BillingPaymentModel(Base):
    """Pagos confirmados de la suscripcion (PLAN.md §8). La clave unica
    (store_id, reference) hace idempotente la reactivacion."""

    __tablename__ = "billing_payments"
    __table_args__ = (UniqueConstraint("store_id", "reference", name="uq_billing_payments_store_reference"),)

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False, index=True)
    reference = Column(String(120), nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    currency = Column(String(3), nullable=False, default="BOB")
    months = Column(Integer, nullable=False, default=1)
    paid_at = Column(DateTime(timezone=True), nullable=False)
    recorded_by = Column(GUID(), ForeignKey("users.id"), nullable=True)
    recorded_by_email = Column(String(255), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    method = Column(String(20), nullable=True)
    internal_note = Column(Text, nullable=True)
    # confirmed | voided. Un pago anulado no se borra (migracion 050).
    status = Column(String(20), nullable=False, default="confirmed", server_default="confirmed")
    previous_next_billing_date = Column(DateTime(timezone=True), nullable=True)
    previous_state = Column(JSON, nullable=True)
    voided_at = Column(DateTime(timezone=True), nullable=True)
    voided_by = Column(GUID(), nullable=True)
    voided_by_email = Column(String(255), nullable=True)
    void_reason = Column(Text, nullable=True)
    # Fase 5b: entra en el saldo de la cuenta de cobro (los pagos de antes, no).
    in_ledger = Column(Boolean, nullable=False, default=False, server_default=false())
