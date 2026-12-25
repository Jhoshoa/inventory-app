from datetime import UTC, datetime

from sqlalchemy import Boolean, Column, DateTime, String, Text

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class UserModel(Base):
    """La cuenta. El negocio, el rol y el estado en cada negocio están en `memberships`
    (Fase 6c: `store_id` y `role` se borraron, migración 069)."""

    __tablename__ = "users"

    id = Column(GUID(), primary_key=True)
    email = Column(String(255), unique=True, nullable=False)
    full_name = Column(String(100))
    is_active = Column(Boolean, default=True)
    # Obsoleta desde 047 (se mantiene por si hay que volver atras); usar platform_role.
    is_platform_admin = Column(Boolean, nullable=False, default=False)
    platform_role = Column(String(20), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(UTC))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(UTC), onupdate=lambda: datetime.now(UTC))
    last_login_at = Column(DateTime(timezone=True))
    password_hash = Column(Text, nullable=True)
