"""Solicitudes de la cuenta (migración 065): otro negocio, más sucursales o una función."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import CheckConstraint, Column, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class StoreRequestModel(Base):
    __tablename__ = "store_requests"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id"))
    user_id = Column(GUID(), ForeignKey("users.id"), nullable=False)
    user_email = Column(String(255), nullable=False)
    kind = Column(String(20), nullable=False)
    store_name = Column(String(120))
    business_type = Column(String(80))
    city = Column(String(80))
    feature_key = Column(String(40))
    branches_wanted = Column(Integer)
    note = Column(Text)
    status = Column(String(20), nullable=False, default="open")
    decision_note = Column(Text)
    decided_by_email = Column(String(255))
    decided_at = Column(DateTime(timezone=True))
    created_store_id = Column(GUID(), ForeignKey("stores.id"))
    idempotency_key = Column(String(64))
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))

    __table_args__ = (
        UniqueConstraint("idempotency_key", name="uq_store_requests_key"),
        CheckConstraint("kind IN ('new_store', 'more_branches', 'feature')", name="ck_store_requests_kind"),
        CheckConstraint("status IN ('open', 'approved', 'rejected')", name="ck_store_requests_status"),
        Index("ix_store_requests_status_created", "status", "created_at"),
        Index("ix_store_requests_user", "user_id", "status"),
    )
