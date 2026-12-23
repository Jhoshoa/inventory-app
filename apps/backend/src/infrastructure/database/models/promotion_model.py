import uuid
from datetime import UTC, datetime

from sqlalchemy import CheckConstraint, Column, DateTime, ForeignKey, Numeric, String, Text
from sqlalchemy.orm import relationship

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class PromotionModel(Base):
    """Promoción con inicio y fin (migración 055, Planes v2 §3.4)."""

    __tablename__ = "promotions"
    __table_args__ = (
        CheckConstraint("monthly_price > 0", name="ck_promotions_price_positive"),
        CheckConstraint("ends_at > starts_at", name="ck_promotions_ends_after_start"),
    )

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    name = Column(String(80), nullable=False)
    plan_code = Column(String(40), nullable=False, index=True)
    monthly_price = Column(Numeric(12, 2), nullable=False)
    starts_at = Column(DateTime(timezone=True), nullable=False)
    ends_at = Column(DateTime(timezone=True), nullable=False, index=True)
    reason = Column(Text, nullable=False)
    created_by_email = Column(String(255), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    ended_at = Column(DateTime(timezone=True), nullable=True)
    ended_by_email = Column(String(255), nullable=True)
    end_reason = Column(Text, nullable=True)

    stores = relationship("PromotionStoreModel", cascade="all, delete-orphan", lazy="selectin")


class PromotionStoreModel(Base):
    """Tiendas elegidas de una promoción. Sin filas, la promoción es para todo el plan."""

    __tablename__ = "promotion_stores"

    promotion_id = Column(GUID(), ForeignKey("promotions.id", ondelete="CASCADE"), primary_key=True)
    store_id = Column(GUID(), ForeignKey("stores.id", ondelete="CASCADE"), primary_key=True, index=True)
