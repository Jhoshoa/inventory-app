import uuid
from datetime import UTC, datetime

from sqlalchemy import JSON, Boolean, Column, DateTime, Numeric, String, Text, UniqueConstraint

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class PlanModel(Base):
    """Una fila por precio de un plan: cambiar el precio agrega una fila vigente desde
    (migracion 052). Lo cobrado no cambia."""

    __tablename__ = "plans"
    __table_args__ = (UniqueConstraint("code", "effective_from", name="uq_plans_code_effective_from"),)

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    code = Column(String(40), nullable=False, index=True)
    name = Column(String(80), nullable=False)
    monthly_price = Column(Numeric(12, 2), nullable=False)
    extra_branch_price = Column(Numeric(12, 2), nullable=True)
    currency = Column(String(3), nullable=False, default="BOB")
    is_public = Column(Boolean, nullable=False, default=True)
    description = Column(Text, nullable=True)
    features = Column(JSON, nullable=False, default=list, server_default="[]")
    effective_from = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    created_by_email = Column(String(255), nullable=True)
    retired_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
