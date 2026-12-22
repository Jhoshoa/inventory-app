"""users.platform_role (admin | billing | support) en lugar de is_platform_admin

is_platform_admin queda en la tabla (sin uso) para poder volver atras sin perder
datos; se borra en una migracion posterior.

Revision ID: 047
Revises: 046
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "047"
down_revision: str | None = "046"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ROLES = ("admin", "billing", "support")


def _columns(table: str) -> set[str]:
    return {c["name"] for c in inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    if "platform_role" not in _columns("users"):
        op.add_column("users", sa.Column("platform_role", sa.String(20), nullable=True))
        op.create_check_constraint(
            "ck_users_platform_role",
            "users",
            "platform_role IS NULL OR platform_role IN ('admin', 'billing', 'support')",
        )
    op.execute("UPDATE users SET platform_role = 'admin' WHERE is_platform_admin = true AND platform_role IS NULL")


def downgrade() -> None:
    if "platform_role" not in _columns("users"):
        return
    op.execute("UPDATE users SET is_platform_admin = COALESCE(platform_role = 'admin', false)")
    op.drop_constraint("ck_users_platform_role", "users", type_="check")
    op.drop_column("users", "platform_role")
