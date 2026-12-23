"""promotions y promotion_stores (docs/planes-v2/PLAN.md §3.4)

- promotions: precio al mes rebajado con inicio y fin (obligatorio), para un plan.
  Terminar antes guarda ended_at, quién y por qué: nada se borra.
- promotion_stores: tiendas elegidas. Sin filas, la promoción es para todo el plan.

Revision ID: 055
Revises: 054
Create Date: 2026-12-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "055"
down_revision: str | None = "054"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    if not inspect(bind).has_table("promotions"):
        op.create_table(
            "promotions",
            sa.Column("id", UUID(as_uuid=True), primary_key=True),
            sa.Column("name", sa.String(80), nullable=False),
            sa.Column("plan_code", sa.String(40), nullable=False),
            sa.Column("monthly_price", sa.Numeric(12, 2), nullable=False),
            sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("ends_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("reason", sa.Text(), nullable=False),
            sa.Column("created_by_email", sa.String(255), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("ended_by_email", sa.String(255), nullable=True),
            sa.Column("end_reason", sa.Text(), nullable=True),
            sa.CheckConstraint("monthly_price > 0", name="ck_promotions_price_positive"),
            sa.CheckConstraint("ends_at > starts_at", name="ck_promotions_ends_after_start"),
        )
        op.create_index("ix_promotions_plan_code", "promotions", ["plan_code"])
        op.create_index("ix_promotions_ends_at", "promotions", ["ends_at"])
    if not inspect(bind).has_table("promotion_stores"):
        op.create_table(
            "promotion_stores",
            sa.Column(
                "promotion_id", UUID(as_uuid=True), sa.ForeignKey("promotions.id", ondelete="CASCADE"), primary_key=True
            ),
            sa.Column("store_id", UUID(as_uuid=True), sa.ForeignKey("stores.id", ondelete="CASCADE"), primary_key=True),
        )
        op.create_index("ix_promotion_stores_store_id", "promotion_stores", ["store_id"])


def downgrade() -> None:
    bind = op.get_bind()
    if inspect(bind).has_table("promotion_stores"):
        op.drop_table("promotion_stores")
    if inspect(bind).has_table("promotions"):
        op.drop_table("promotions")
