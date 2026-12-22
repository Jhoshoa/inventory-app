import uuid
from datetime import UTC, datetime

from sqlalchemy import Column, DateTime, ForeignKey, String, UniqueConstraint

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class BillingNotificationModel(Base):
    """Correos del ciclo de cobro ya enviados (PLAN.md §9). La clave unica
    (store_id, kind, period) evita repetir un aviso aunque el trabajo corra dos
    veces o en dos workers."""

    __tablename__ = "billing_notifications"
    __table_args__ = (
        UniqueConstraint("store_id", "kind", "period", name="uq_billing_notifications_store_kind_period"),
    )

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    kind = Column(String(40), nullable=False)
    period = Column(String(120), nullable=False)
    sent_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
