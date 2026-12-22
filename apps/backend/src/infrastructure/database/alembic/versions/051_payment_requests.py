"""payment_requests: solicitudes de "Pagar ahora" para la bandeja Por cobrar

A lo sumo una abierta por tienda (indice unico parcial).

Revision ID: 051
Revises: 050
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "051"
down_revision: str | None = "050"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if inspect(op.get_bind()).has_table("payment_requests"):
        return
    op.create_table(
        "payment_requests",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("store_id", UUID(as_uuid=True), sa.ForeignKey("stores.id"), nullable=False),
        sa.Column("requested_by", UUID(as_uuid=True), nullable=True),
        sa.Column("requested_by_email", sa.String(255), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        sa.Column("closed_by", UUID(as_uuid=True), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("payment_id", UUID(as_uuid=True), nullable=True),
        sa.CheckConstraint("status IN ('open', 'paid', 'dismissed')", name="ck_payment_requests_status"),
    )
    op.create_index(
        "uq_payment_requests_open_store",
        "payment_requests",
        ["store_id"],
        unique=True,
        postgresql_where=sa.text("status = 'open'"),
    )
    op.create_index("ix_payment_requests_status_requested", "payment_requests", ["status", "requested_at"])


def downgrade() -> None:
    if inspect(op.get_bind()).has_table("payment_requests"):
        op.drop_table("payment_requests")
