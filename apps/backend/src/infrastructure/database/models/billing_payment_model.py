import uuid
from datetime import UTC, datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, Numeric, String, UniqueConstraint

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
