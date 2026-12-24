"""Cuenta de cobro (migración 064): cargos con sus líneas guardadas tal cual."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class BillingChargeModel(Base):
    __tablename__ = "billing_charges"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    # period: un mes pagado; adjustment: un ajuste (diferencia proporcional, cargo a mano).
    kind = Column(String(20), nullable=False)
    concept = Column(String(200), nullable=False)
    period_start = Column(DateTime(timezone=True))
    period_end = Column(DateTime(timezone=True))
    amount = Column(Numeric(12, 2), nullable=False)
    status = Column(String(20), nullable=False, default="active")
    # El pago que armó el cargo del mes (anular el pago anula sus cargos).
    source_payment_id = Column(GUID(), ForeignKey("billing_payments.id"))
    # Un doble toque al crear un ajuste no crea dos.
    idempotency_key = Column(String(64))
    note = Column(Text)
    created_by_email = Column(String(255), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    voided_at = Column(DateTime(timezone=True))
    void_reason = Column(Text)

    __table_args__ = (
        UniqueConstraint("store_id", "idempotency_key", name="uq_billing_charges_store_key"),
        CheckConstraint("kind IN ('period', 'adjustment')", name="ck_billing_charges_kind"),
        CheckConstraint("status IN ('active', 'void')", name="ck_billing_charges_status"),
        CheckConstraint("amount > 0", name="ck_billing_charges_amount_positive"),
        Index("ix_billing_charges_store_created", "store_id", "created_at"),
        Index(
            "uq_billing_charges_store_period",
            "store_id",
            "period_start",
            unique=True,
            postgresql_where=text("kind = 'period' AND status = 'active'"),
            sqlite_where=text("kind = 'period' AND status = 'active'"),
        ),
    )


class BillingChargeLineModel(Base):
    __tablename__ = "billing_charge_lines"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    charge_id = Column(GUID(), ForeignKey("billing_charges.id", ondelete="CASCADE"), nullable=False)
    position = Column(Integer, nullable=False)
    kind = Column(String(30), nullable=False)
    concept = Column(String(200), nullable=False)
    quantity = Column(Integer, nullable=False)
    unit_price = Column(Numeric(12, 2), nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)

    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_billing_charge_lines_quantity_positive"),
        Index("ix_billing_charge_lines_charge", "charge_id", "position"),
    )
