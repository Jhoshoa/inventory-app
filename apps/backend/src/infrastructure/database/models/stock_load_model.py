"""Cargas de stock por CSV aplicadas (migración 062): la clave de la revisión, para que un
reintento no sume dos veces, y la huella del contenido, para avisar si se repite el archivo."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import CheckConstraint, Column, DateTime, ForeignKey, ForeignKeyConstraint, Index, Integer, String

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class StockLoadModel(Base):
    __tablename__ = "stock_loads"

    # La clave que dio la revisión (vista previa).
    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    branch_id = Column(GUID(), nullable=False)
    # sha256 de los pares producto:cantidad ordenados (no del texto: SKU o código de barras,
    # comas o punto y coma, el orden de las filas no cambian la huella).
    content_hash = Column(String(64), nullable=False)
    rows = Column(Integer, nullable=False)
    units = Column(Integer, nullable=False)
    created_by_user_id = Column(GUID(), ForeignKey("users.id"))
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))

    __table_args__ = (
        CheckConstraint("rows > 0 AND units > 0", name="ck_stock_loads_positive"),
        ForeignKeyConstraint(["store_id", "branch_id"], ["branches.store_id", "branches.id"], name="fk_stock_loads_branch"),
        Index("ix_stock_loads_branch_hash", "store_id", "branch_id", "content_hash", "created_at"),
    )
