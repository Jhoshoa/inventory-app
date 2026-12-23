"""plans.retired_at: retirar un plan (docs/planes-v2/PLAN.md §3.3)

Retirar agrega una versión del plan con retired_at: deja de poder elegirse y
su historia de precios queda. Solo se permite sin tiendas en el plan.

Revision ID: 054
Revises: 053
Create Date: 2026-12-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "054"
down_revision: str | None = "053"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _columns() -> set[str]:
    return {c["name"] for c in inspect(op.get_bind()).get_columns("plans")}


def upgrade() -> None:
    if "retired_at" not in _columns():
        op.add_column("plans", sa.Column("retired_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    if "retired_at" in _columns():
        op.drop_column("plans", "retired_at")
