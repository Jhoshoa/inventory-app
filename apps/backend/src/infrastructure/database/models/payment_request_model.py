import uuid
from datetime import UTC, datetime

from sqlalchemy import Column, DateTime, ForeignKey, Index, String, Text, text

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class PaymentRequestModel(Base):
    """Solicitudes de pago del dueno (PLAN.md §6.4). A lo sumo una abierta por
    tienda (indice unico parcial, migracion 051)."""

    __tablename__ = "payment_requests"
    __table_args__ = (
        Index(
            "uq_payment_requests_open_store",
            "store_id",
            unique=True,
            postgresql_where=text("status = 'open'"),
            sqlite_where=text("status = 'open'"),
        ),
        Index("ix_payment_requests_status_requested", "status", "requested_at"),
    )

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    requested_by = Column(GUID(), nullable=True)
    requested_by_email = Column(String(255), nullable=False)
    requested_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    status = Column(String(20), nullable=False, default="open", server_default="open")
    closed_by = Column(GUID(), nullable=True)
    closed_at = Column(DateTime(timezone=True), nullable=True)
    note = Column(Text, nullable=True)
    payment_id = Column(GUID(), nullable=True)
