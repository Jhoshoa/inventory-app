"""Pedidos de borrado de cuenta (migración 072, fase B2)."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import JSON, CheckConstraint, Column, DateTime, ForeignKey, Index, String, Text, text

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class AccountDeletionRequestModel(Base):
    __tablename__ = "account_deletion_requests"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    user_id = Column(GUID(), ForeignKey("users.id"), nullable=False)
    # Al terminar queda enmascarado (a***@dominio): no se guarda el correo de quien se borró.
    user_email = Column(String(255), nullable=False)
    source = Column(String(10), nullable=False, default="web")
    reason = Column(Text)
    status = Column(String(20), nullable=False, default="pending")
    store_ids = Column(JSON, nullable=False, default=list)
    requested_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    scheduled_for = Column(DateTime(timezone=True), nullable=False)
    cancelled_at = Column(DateTime(timezone=True))
    decided_by_email = Column(String(255))
    decided_at = Column(DateTime(timezone=True))
    decision_note = Column(Text)
    exported_at = Column(DateTime(timezone=True))
    exported_by_email = Column(String(255))
    completed_at = Column(DateTime(timezone=True))
    auth_deleted_at = Column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'cancelled', 'rejected', 'completed')", name="ck_account_deletion_requests_status"
        ),
        CheckConstraint("source IN ('web', 'app')", name="ck_account_deletion_requests_source"),
        Index("ix_account_deletion_requests_status", "status", "requested_at"),
        Index("ix_account_deletion_requests_user", "user_id", "status"),
        # Un solo pedido abierto por persona: un doble toque no crea dos.
        Index(
            "uq_account_deletion_requests_pending",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'pending'"),
            sqlite_where=text("status = 'pending'"),
        ),
    )
