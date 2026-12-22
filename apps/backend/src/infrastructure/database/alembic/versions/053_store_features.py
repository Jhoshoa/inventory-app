"""store_features y funciones de cada plan (PLAN de plataforma §6.7 y §8)

- plans.features: claves de funciones incluidas. Multi-sucursal trae multi_branch,
  transfers, branch_manager_role y consolidated_reports; Estándar, ninguna.
- store_features: funciones prendidas o apagadas a mano por tienda, con límite,
  fecha de fin y nota. Sin filas, la tienda tiene lo de su plan (como hoy).

Revision ID: 053
Revises: 052
Create Date: 2026-12-23
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "053"
down_revision: str | None = "052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MULTI_BRANCH_FEATURES = ["multi_branch", "transfers", "branch_manager_role", "consolidated_reports"]


def upgrade() -> None:
    bind = op.get_bind()
    plan_columns = {c["name"] for c in inspect(bind).get_columns("plans")}
    if "features" not in plan_columns:
        op.add_column("plans", sa.Column("features", sa.JSON(), nullable=False, server_default="[]"))
        bind.execute(
            sa.text("UPDATE plans SET features = CAST(:features AS JSON) WHERE code = 'multi_branch'"),
            {"features": json.dumps(MULTI_BRANCH_FEATURES)},
        )

    if not inspect(bind).has_table("store_features"):
        op.create_table(
            "store_features",
            sa.Column("id", UUID(as_uuid=True), primary_key=True),
            sa.Column(
                "store_id", UUID(as_uuid=True), sa.ForeignKey("stores.id", ondelete="CASCADE"), nullable=False
            ),
            sa.Column("feature", sa.String(40), nullable=False),
            sa.Column("enabled", sa.Boolean(), nullable=False),
            sa.Column("limit_value", sa.Integer(), nullable=True),
            sa.Column("source", sa.String(20), nullable=False, server_default="manual"),
            sa.Column("granted_by", UUID(as_uuid=True), nullable=True),
            sa.Column("granted_by_email", sa.String(255), nullable=True),
            sa.Column("granted_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("note", sa.Text(), nullable=True),
            sa.UniqueConstraint("store_id", "feature", name="uq_store_features_store_feature"),
            sa.CheckConstraint("source IN ('manual', 'plan')", name="ck_store_features_source"),
            sa.CheckConstraint("limit_value IS NULL OR limit_value > 0", name="ck_store_features_limit_positive"),
        )
        op.create_index("ix_store_features_store_id", "store_features", ["store_id"])


def downgrade() -> None:
    bind = op.get_bind()
    if inspect(bind).has_table("store_features"):
        op.drop_table("store_features")
    if "features" in {c["name"] for c in inspect(bind).get_columns("plans")}:
        op.drop_column("plans", "features")
