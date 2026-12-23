import uuid
from datetime import UTC, datetime

from sqlalchemy import JSON, Column, DateTime, ForeignKey, Index, String, Text, UniqueConstraint

from src.infrastructure.database.models.branch_model import branch_fk, branch_id_column
from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class HeldSyncChangeModel(Base):
    """Venta sin conexion hecha despues del corte de una tienda en consulta.

    Se guarda completa y sin aplicar (no toca stock ni caja); se aplica al
    reactivar la tienda. Nunca se descarta (docs/suscripcion/PLAN.md §7).
    """

    __tablename__ = "held_sync_changes"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    branch_id = branch_id_column()
    device_id = Column(String(100), nullable=False)
    client_change_id = Column(String(120), nullable=False)
    entity = Column(String(40), nullable=False)
    operation = Column(String(40), nullable=False)
    entity_id = Column(GUID(), nullable=False)
    payload = Column(JSON, nullable=False)
    client_created_at = Column(DateTime(timezone=True), nullable=False)
    user_id = Column(GUID(), ForeignKey("users.id"), nullable=True)
    user_role = Column(String(20), nullable=True)
    # held -> applied | conflict
    status = Column(String(20), nullable=False, default="held")
    error_detail = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    resolved_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("store_id", "device_id", "client_change_id", name="uq_held_sync_changes_store_device_change"),
        Index("ix_held_sync_changes_store_status", "store_id", "status"),
        branch_fk("held_sync_changes"),
    )
