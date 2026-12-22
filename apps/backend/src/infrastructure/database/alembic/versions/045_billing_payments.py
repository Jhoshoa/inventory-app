"""billing_payments (pagos confirmados; la referencia unica hace idempotente la reactivacion)

Revision ID: 045
Revises: 044
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "045"
down_revision: str | None = "044"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _has_table(name: str) -> bool:
    return inspect(op.get_bind()).has_table(name)


def upgrade() -> None:
    if _has_table("billing_payments"):
        return
    op.create_table(
        "billing_payments",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("store_id", UUID(as_uuid=True), sa.ForeignKey("stores.id"), nullable=False),
        sa.Column("reference", sa.String(120), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False, server_default="BOB"),
        sa.Column("months", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("recorded_by", UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("recorded_by_email", sa.String(255), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("store_id", "reference", name="uq_billing_payments_store_reference"),
    )
    op.create_index("ix_billing_payments_store_id", "billing_payments", ["store_id"])


def downgrade() -> None:
    if _has_table("billing_payments"):
        op.drop_index("ix_billing_payments_store_id", table_name="billing_payments")
        op.drop_table("billing_payments")
