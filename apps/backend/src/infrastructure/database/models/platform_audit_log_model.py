import uuid
from datetime import UTC, datetime

from sqlalchemy import JSON, Column, DateTime, Index, String, Text

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class PlatformAuditLogModel(Base):
    """Registro de lo que hace el personal de la plataforma. Solo se agrega
    (en Postgres un trigger rechaza UPDATE y DELETE, migracion 048).

    Sin claves foraneas a proposito: el registro sobrevive aunque se borre la
    tienda o la persona.
    """

    __tablename__ = "platform_audit_log"
    __table_args__ = (
        Index("ix_platform_audit_log_store_created", "store_id", "created_at"),
        Index("ix_platform_audit_log_created", "created_at"),
    )

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    actor_id = Column(GUID(), nullable=False)
    actor_email = Column(String(255), nullable=False)
    action = Column(String(60), nullable=False)
    store_id = Column(GUID(), nullable=True)
    before = Column(JSON, nullable=True)
    after = Column(JSON, nullable=True)
    reason = Column(Text, nullable=True)
    ip = Column(String(64), nullable=True)
    user_agent = Column(String(300), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
