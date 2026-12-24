import uuid
from datetime import UTC, datetime

from sqlalchemy import false, Boolean, Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class StoreFeatureModel(Base):
    """Funciones prendidas o apagadas a mano por tienda (migración 053). Sin filas:
    la tienda tiene lo de su plan."""

    __tablename__ = "store_features"
    __table_args__ = (UniqueConstraint("store_id", "feature", name="uq_store_features_store_feature"),)

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id", ondelete="CASCADE"), nullable=False, index=True)
    feature = Column(String(40), nullable=False)
    enabled = Column(Boolean, nullable=False)
    limit_value = Column(Integer, nullable=True)
    source = Column(String(20), nullable=False, default="manual")
    granted_by = Column(GUID(), nullable=True)
    granted_by_email = Column(String(255), nullable=True)
    granted_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    expires_at = Column(DateTime(timezone=True), nullable=True)
    note = Column(Text, nullable=True)
    # Fase 5d: se cobra como complemento.
    charged = Column(Boolean, nullable=False, default=False, server_default=false())
