"""Precio de una función como complemento (migración 066, Fase 5d)."""

from datetime import UTC, datetime

from sqlalchemy import CheckConstraint, Column, DateTime, Numeric, String

from src.infrastructure.database.models.product_model import Base


class FeaturePriceModel(Base):
    __tablename__ = "feature_prices"

    feature_key = Column(String(40), primary_key=True)
    monthly_price = Column(Numeric(12, 2), nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    updated_by_email = Column(String(255), nullable=False)

    __table_args__ = (CheckConstraint("monthly_price > 0", name="ck_feature_prices_positive"),)
