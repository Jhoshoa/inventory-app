"""Pedir el borrado de la cuenta (fase B2, docs/mobile/PLAN.md §8)

- Tabla `account_deletion_requests`: quién pidió, cuándo se puede ejecutar (30 días), si se
  exportó, quién la ejecutó o rechazó. Un solo pedido abierto por persona (índice parcial).
- `stores.deletion_requested_at`: la única dueña lo pidió; la tienda queda en solo lectura.
- `stores.deleted_at`: la tienda se borró (queda sin datos, con su registro de cobros).
- Solo agrega: no toca filas existentes. Columnas sin valor por defecto (no reescriben la
  tabla). Se puede correr dos veces y bajar. RLS: lo cierra `rls_lockdown` al final del upgrade.

Revision ID: 072
Revises: 071
Create Date: 2026-12-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "072"
down_revision: str | None = "071"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "account_deletion_requests"
STORE_COLUMNS = ("deletion_requested_at", "deleted_at")


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    inspector = inspect(bind)
    existing = {c["name"] for c in inspector.get_columns("stores")}
    for name in STORE_COLUMNS:
        if name not in existing:
            op.add_column("stores", sa.Column(name, sa.DateTime(timezone=True), nullable=True))

    if TABLE in set(inspector.get_table_names()):
        return
    op.create_table(
        TABLE,
        sa.Column("id", UUID(as_uuid=True), nullable=False),
        sa.Column("user_id", UUID(as_uuid=True), nullable=False),
        sa.Column("user_email", sa.String(255), nullable=False),
        sa.Column("source", sa.String(10), nullable=False, server_default="web"),
        sa.Column("reason", sa.Text()),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("store_ids", sa.JSON(), nullable=False, server_default=sa.text("'[]'::json")),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("scheduled_for", sa.DateTime(timezone=True), nullable=False),
        sa.Column("cancelled_at", sa.DateTime(timezone=True)),
        sa.Column("decided_by_email", sa.String(255)),
        sa.Column("decided_at", sa.DateTime(timezone=True)),
        sa.Column("decision_note", sa.Text()),
        sa.Column("exported_at", sa.DateTime(timezone=True)),
        sa.Column("exported_by_email", sa.String(255)),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
        sa.Column("auth_deleted_at", sa.DateTime(timezone=True)),
        sa.PrimaryKeyConstraint("id", name="pk_account_deletion_requests"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_account_deletion_requests_user"),
        sa.CheckConstraint(
            "status IN ('pending', 'cancelled', 'rejected', 'completed')", name="ck_account_deletion_requests_status"
        ),
        sa.CheckConstraint("source IN ('web', 'app')", name="ck_account_deletion_requests_source"),
    )
    op.create_index("ix_account_deletion_requests_status", TABLE, ["status", "requested_at"])
    op.create_index("ix_account_deletion_requests_user", TABLE, ["user_id", "status"])
    op.create_index(
        "uq_account_deletion_requests_pending",
        TABLE,
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("status = 'pending'"),
    )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = inspect(bind)
    if TABLE in set(inspector.get_table_names()):
        op.drop_table(TABLE)
    existing = {c["name"] for c in inspector.get_columns("stores")}
    for name in STORE_COLUMNS:
        if name in existing:
            op.drop_column("stores", name)
