"""Stock por sucursal (plan de sucursales §6.5 y §8.1).

Una fila por producto y sucursal: cuántas unidades hay ahí y su stock mínimo. Sin fila,
el stock en esa sucursal es 0.

Es **la única fuente del stock**, también el de la Principal: `products.stock`/`min_stock`
y los triggers que copiaban de ida (057) y de vuelta (067) se borraron en la Fase 6c
(migración 069; su copia quedó en `legacy_products_stock`).
"""

from datetime import UTC, datetime

from sqlalchemy import (
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
)

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID


class ProductStockModel(Base):
    __tablename__ = "product_stock"

    product_id = Column(GUID(), ForeignKey("products.id", ondelete="CASCADE"), primary_key=True)
    branch_id = Column(GUID(), primary_key=True)
    store_id = Column(GUID(), nullable=False)
    quantity = Column(Integer, nullable=False, default=0, server_default="0")
    min_stock = Column(Integer, nullable=False, default=1, server_default="1")
    # Para la sincronización del stock dividida (Fase 1d).
    version = Column(Integer, nullable=False, default=1, server_default="1")
    updated_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))

    __table_args__ = (
        # La sucursal es del mismo negocio que la fila (§3.8).
        ForeignKeyConstraint(
            ["store_id", "branch_id"],
            ["branches.store_id", "branches.id"],
            name="fk_product_stock_branch",
        ),
        CheckConstraint("quantity >= 0", name="ck_product_stock_quantity"),
        CheckConstraint("min_stock >= 0", name="ck_product_stock_min_stock"),
        # Stock de una sucursal (listas, bajo stock): Fase 3.
        Index("ix_product_stock_branch", "branch_id"),
    )
