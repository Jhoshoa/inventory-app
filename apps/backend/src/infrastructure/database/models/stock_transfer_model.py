"""Transferencias de stock entre sucursales (plan de sucursales §6.6 y §14.11, Fase 4a).

Un documento con estados: borrador → enviada (en camino) → recibida, o cancelada. El stock
se mueve por el mismo camino que una venta (`ProductRepository.update_stock`); estas tablas
guardan qué se mandó, de qué lotes salió y qué llegó.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    CheckConstraint,
    Column,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    UniqueConstraint,
)

from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.types import GUID

TRANSFER_STATUSES = ("draft", "sent", "received", "cancelled")
DIFFERENCE_REASONS = ("missing", "damaged", "other")


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


class StockTransferModel(Base):
    __tablename__ = "stock_transfers"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    # Correlativo por negocio (T-0001). Se asigna bloqueando la fila del negocio.
    number = Column(Integer, nullable=False)
    from_branch_id = Column(GUID(), nullable=False)
    to_branch_id = Column(GUID(), nullable=False)
    status = Column(String(20), nullable=False, default="draft")
    note = Column(String(200))
    # Un doble toque al crear devuelve el mismo borrador.
    client_key = Column(String(64))
    created_by_user_id = Column(GUID(), ForeignKey("users.id"))
    sent_by_user_id = Column(GUID(), ForeignKey("users.id"))
    sent_at = Column(DateTime(timezone=True))
    received_by_user_id = Column(GUID(), ForeignKey("users.id"))
    received_at = Column(DateTime(timezone=True))
    cancelled_by_user_id = Column(GUID(), ForeignKey("users.id"))
    cancelled_at = Column(DateTime(timezone=True))
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )

    __table_args__ = (
        UniqueConstraint("store_id", "number", name="uq_stock_transfers_store_number"),
        UniqueConstraint("store_id", "client_key", name="uq_stock_transfers_store_client_key"),
        CheckConstraint("from_branch_id <> to_branch_id", name="ck_stock_transfers_distinct_branches"),
        CheckConstraint(_in("status", TRANSFER_STATUSES), name="ck_stock_transfers_status"),
        CheckConstraint("number > 0", name="ck_stock_transfers_number_positive"),
        ForeignKeyConstraint(
            ["store_id", "from_branch_id"], ["branches.store_id", "branches.id"], name="fk_stock_transfers_from_branch"
        ),
        ForeignKeyConstraint(
            ["store_id", "to_branch_id"], ["branches.store_id", "branches.id"], name="fk_stock_transfers_to_branch"
        ),
        Index("ix_stock_transfers_store_to_status", "store_id", "to_branch_id", "status"),
        Index("ix_stock_transfers_store_from_status", "store_id", "from_branch_id", "status"),
    )


class StockTransferItemModel(Base):
    __tablename__ = "stock_transfer_items"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    transfer_id = Column(GUID(), ForeignKey("stock_transfers.id", ondelete="CASCADE"), nullable=False)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    product_id = Column(GUID(), ForeignKey("products.id"), nullable=False)
    quantity = Column(Integer, nullable=False)
    # Al recibir: cuánto llegó (0..quantity) y, si llegó menos, por qué.
    quantity_received = Column(Integer)
    difference_reason = Column(String(20))

    __table_args__ = (
        UniqueConstraint("transfer_id", "product_id", name="uq_stock_transfer_items_transfer_product"),
        CheckConstraint("quantity > 0", name="ck_stock_transfer_items_quantity_positive"),
        CheckConstraint(
            "quantity_received IS NULL OR (quantity_received >= 0 AND quantity_received <= quantity)",
            name="ck_stock_transfer_items_received_range",
        ),
        CheckConstraint(
            f"difference_reason IS NULL OR {_in('difference_reason', DIFFERENCE_REASONS)}",
            name="ck_stock_transfer_items_reason",
        ),
        Index("ix_stock_transfer_items_product", "store_id", "product_id"),
    )


class StockTransferItemBatchModel(Base):
    """De qué lote salió cada parte de un producto al enviar. Lo que no está aquí salió
    del stock "sin lote"."""

    __tablename__ = "stock_transfer_item_batches"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    item_id = Column(GUID(), ForeignKey("stock_transfer_items.id", ondelete="CASCADE"), nullable=False)
    store_id = Column(GUID(), ForeignKey("stores.id"), nullable=False)
    source_batch_id = Column(GUID(), ForeignKey("product_batches.id"), nullable=False)
    expires_on = Column(Date, nullable=False)
    alert_days = Column(Integer, nullable=False)
    quantity = Column(Integer, nullable=False)

    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_stock_transfer_item_batches_quantity_positive"),
        Index("ix_stock_transfer_item_batches_item", "item_id"),
    )
