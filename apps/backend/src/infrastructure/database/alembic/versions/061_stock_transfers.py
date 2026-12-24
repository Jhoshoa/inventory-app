"""Transferencias entre sucursales: stock_transfers, stock_transfer_items y
stock_transfer_item_batches

Fase 4a (plan de sucursales §6.6 y §14.11). Tablas nuevas y vacías: no toca filas
existentes ni otras tablas. Se puede correr dos veces (si ya están, no hace nada) y bajar.

Revision ID: 061
Revises: 060
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "061"
down_revision: str | None = "060"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TRANSFERS = "stock_transfers"
ITEMS = "stock_transfer_items"
ITEM_BATCHES = "stock_transfer_item_batches"


def _uuid(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, UUID(as_uuid=True), nullable=nullable)


def _ts(name: str, nullable: bool = True) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    existing = set(inspect(bind).get_table_names())

    if TRANSFERS not in existing:
        op.create_table(
            TRANSFERS,
            _uuid("id"),
            _uuid("store_id"),
            sa.Column("number", sa.Integer(), nullable=False),
            _uuid("from_branch_id"),
            _uuid("to_branch_id"),
            sa.Column("status", sa.String(20), nullable=False, server_default="draft"),
            sa.Column("note", sa.String(200)),
            sa.Column("client_key", sa.String(64)),
            _uuid("created_by_user_id", True),
            _uuid("sent_by_user_id", True),
            _ts("sent_at"),
            _uuid("received_by_user_id", True),
            _ts("received_at"),
            _uuid("cancelled_by_user_id", True),
            _ts("cancelled_at"),
            _ts("created_at", False),
            _ts("updated_at", False),
            sa.PrimaryKeyConstraint("id", name="pk_stock_transfers"),
            sa.ForeignKeyConstraint(["store_id"], ["stores.id"], name="fk_stock_transfers_store"),
            sa.ForeignKeyConstraint(
                ["store_id", "from_branch_id"], ["branches.store_id", "branches.id"], name="fk_stock_transfers_from_branch"
            ),
            sa.ForeignKeyConstraint(
                ["store_id", "to_branch_id"], ["branches.store_id", "branches.id"], name="fk_stock_transfers_to_branch"
            ),
            *(
                sa.ForeignKeyConstraint([column], ["users.id"], name=f"fk_stock_transfers_{column}")
                for column in ("created_by_user_id", "sent_by_user_id", "received_by_user_id", "cancelled_by_user_id")
            ),
            sa.UniqueConstraint("store_id", "number", name="uq_stock_transfers_store_number"),
            sa.UniqueConstraint("store_id", "client_key", name="uq_stock_transfers_store_client_key"),
            sa.CheckConstraint("from_branch_id <> to_branch_id", name="ck_stock_transfers_distinct_branches"),
            sa.CheckConstraint(
                "status IN ('draft', 'sent', 'received', 'cancelled')", name="ck_stock_transfers_status"
            ),
            sa.CheckConstraint("number > 0", name="ck_stock_transfers_number_positive"),
        )
        op.create_index("ix_stock_transfers_store_to_status", TRANSFERS, ["store_id", "to_branch_id", "status"])
        op.create_index("ix_stock_transfers_store_from_status", TRANSFERS, ["store_id", "from_branch_id", "status"])

    if ITEMS not in existing:
        op.create_table(
            ITEMS,
            _uuid("id"),
            _uuid("transfer_id"),
            _uuid("store_id"),
            _uuid("product_id"),
            sa.Column("quantity", sa.Integer(), nullable=False),
            sa.Column("quantity_received", sa.Integer()),
            sa.Column("difference_reason", sa.String(20)),
            sa.PrimaryKeyConstraint("id", name="pk_stock_transfer_items"),
            sa.ForeignKeyConstraint(
                ["transfer_id"], [f"{TRANSFERS}.id"], name="fk_stock_transfer_items_transfer", ondelete="CASCADE"
            ),
            sa.ForeignKeyConstraint(["store_id"], ["stores.id"], name="fk_stock_transfer_items_store"),
            sa.ForeignKeyConstraint(["product_id"], ["products.id"], name="fk_stock_transfer_items_product"),
            sa.UniqueConstraint("transfer_id", "product_id", name="uq_stock_transfer_items_transfer_product"),
            sa.CheckConstraint("quantity > 0", name="ck_stock_transfer_items_quantity_positive"),
            sa.CheckConstraint(
                "quantity_received IS NULL OR (quantity_received >= 0 AND quantity_received <= quantity)",
                name="ck_stock_transfer_items_received_range",
            ),
            sa.CheckConstraint(
                "difference_reason IS NULL OR difference_reason IN ('missing', 'damaged', 'other')",
                name="ck_stock_transfer_items_reason",
            ),
        )
        op.create_index("ix_stock_transfer_items_product", ITEMS, ["store_id", "product_id"])

    if ITEM_BATCHES not in existing:
        op.create_table(
            ITEM_BATCHES,
            _uuid("id"),
            _uuid("item_id"),
            _uuid("store_id"),
            _uuid("source_batch_id"),
            sa.Column("expires_on", sa.Date(), nullable=False),
            sa.Column("alert_days", sa.Integer(), nullable=False),
            sa.Column("quantity", sa.Integer(), nullable=False),
            sa.PrimaryKeyConstraint("id", name="pk_stock_transfer_item_batches"),
            sa.ForeignKeyConstraint(
                ["item_id"], [f"{ITEMS}.id"], name="fk_stock_transfer_item_batches_item", ondelete="CASCADE"
            ),
            sa.ForeignKeyConstraint(["store_id"], ["stores.id"], name="fk_stock_transfer_item_batches_store"),
            sa.ForeignKeyConstraint(
                ["source_batch_id"], ["product_batches.id"], name="fk_stock_transfer_item_batches_batch"
            ),
            sa.CheckConstraint("quantity > 0", name="ck_stock_transfer_item_batches_quantity_positive"),
        )
        op.create_index("ix_stock_transfer_item_batches_item", ITEM_BATCHES, ["item_id"])


def downgrade() -> None:
    bind = op.get_bind()
    existing = set(inspect(bind).get_table_names())
    for table in (ITEM_BATCHES, ITEMS, TRANSFERS):
        if table in existing:
            op.drop_table(table)
