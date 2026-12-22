"""stores.read_only_since y held_sync_changes (modo consulta, ventas en espera)

Revision ID: 043
Revises: 042
Create Date: 2026-12-22

read_only_since es el momento en que la tienda dejo de tener acceso completo:
las ventas sin conexion hechas despues quedan en espera en held_sync_changes y
se aplican al reactivar (docs/suscripcion/PLAN.md §7). Las tiendas que ya
estaban suspendidas o archivadas toman suspended_at como corte.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "043"
down_revision: str | None = "042"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _has_column(table: str, name: str) -> bool:
    return any(column["name"] == name for column in inspect(op.get_bind()).get_columns(table))


def _has_table(name: str) -> bool:
    return inspect(op.get_bind()).has_table(name)


def upgrade() -> None:
    if not _has_column("stores", "read_only_since"):
        op.add_column("stores", sa.Column("read_only_since", sa.DateTime(timezone=True), nullable=True))
        op.execute(
            "UPDATE stores SET read_only_since = suspended_at "
            "WHERE access_status IN ('suspended', 'archived') AND suspended_at IS NOT NULL"
        )

    if not _has_table("held_sync_changes"):
        op.create_table(
            "held_sync_changes",
            sa.Column("id", UUID(as_uuid=True), primary_key=True),
            sa.Column("store_id", UUID(as_uuid=True), sa.ForeignKey("stores.id"), nullable=False),
            sa.Column("device_id", sa.String(100), nullable=False),
            sa.Column("client_change_id", sa.String(120), nullable=False),
            sa.Column("entity", sa.String(40), nullable=False),
            sa.Column("operation", sa.String(40), nullable=False),
            sa.Column("entity_id", UUID(as_uuid=True), nullable=False),
            sa.Column("payload", sa.JSON(), nullable=False),
            sa.Column("client_created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("user_role", sa.String(20), nullable=True),
            sa.Column("status", sa.String(20), nullable=False, server_default="held"),
            sa.Column("error_detail", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
            sa.UniqueConstraint(
                "store_id", "device_id", "client_change_id", name="uq_held_sync_changes_store_device_change"
            ),
        )
        op.create_index("ix_held_sync_changes_store_status", "held_sync_changes", ["store_id", "status"])


def downgrade() -> None:
    if _has_table("held_sync_changes"):
        op.drop_index("ix_held_sync_changes_store_status", table_name="held_sync_changes")
        op.drop_table("held_sync_changes")
    if _has_column("stores", "read_only_since"):
        op.drop_column("stores", "read_only_since")
