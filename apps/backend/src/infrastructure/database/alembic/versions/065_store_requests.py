"""Solicitudes de la cuenta: otro negocio, más sucursales o una función (Fase 5c)

Plan de sucursales §14.12.6. El dueño no puede crear otro negocio solo: lo pide y la
plataforma lo crea. La misma tabla guarda las altas directas del admin (sin solicitud), con
su clave, así un doble toque no crea dos negocios y queda el historial de altas.

- Tabla nueva y vacía; no toca ninguna otra.
- Clave única por alta (`idempotency_key`).
- Se puede correr dos veces y bajar.

Revision ID: 065
Revises: 064
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "065"
down_revision: str | None = "064"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "store_requests"


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    if TABLE in set(inspect(bind).get_table_names()):
        return
    op.create_table(
        TABLE,
        sa.Column("id", UUID(as_uuid=True), nullable=False),
        # El negocio desde donde se pidió (None en un alta directa del admin).
        sa.Column("store_id", UUID(as_uuid=True)),
        sa.Column("user_id", UUID(as_uuid=True), nullable=False),
        sa.Column("user_email", sa.String(255), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("store_name", sa.String(120)),
        sa.Column("business_type", sa.String(80)),
        sa.Column("city", sa.String(80)),
        sa.Column("feature_key", sa.String(40)),
        sa.Column("branches_wanted", sa.Integer()),
        sa.Column("note", sa.Text()),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        sa.Column("decision_note", sa.Text()),
        sa.Column("decided_by_email", sa.String(255)),
        sa.Column("decided_at", sa.DateTime(timezone=True)),
        sa.Column("created_store_id", UUID(as_uuid=True)),
        sa.Column("idempotency_key", sa.String(64)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_store_requests"),
        sa.ForeignKeyConstraint(["store_id"], ["stores.id"], name="fk_store_requests_store"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_store_requests_user"),
        sa.ForeignKeyConstraint(["created_store_id"], ["stores.id"], name="fk_store_requests_created_store"),
        sa.UniqueConstraint("idempotency_key", name="uq_store_requests_key"),
        sa.CheckConstraint("kind IN ('new_store', 'more_branches', 'feature')", name="ck_store_requests_kind"),
        sa.CheckConstraint("status IN ('open', 'approved', 'rejected')", name="ck_store_requests_status"),
    )
    op.create_index("ix_store_requests_status_created", TABLE, ["status", "created_at"])
    op.create_index("ix_store_requests_user", TABLE, ["user_id", "status"])


def downgrade() -> None:
    if TABLE in set(inspect(op.get_bind()).get_table_names()):
        op.drop_table(TABLE)
