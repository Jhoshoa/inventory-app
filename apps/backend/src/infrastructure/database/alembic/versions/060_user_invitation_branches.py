"""Sucursales de cada invitación: user_invitation_branches

Fase 3c (plan de sucursales §6.3 v2): el dueño invita a alguien a una o varias
sucursales y, al aceptar, la membresía queda en esas. Tabla nueva y vacía: las
invitaciones de antes siguen igual (sin filas = la Principal).

Solo crea una tabla (sin tocar filas existentes); se puede repetir y bajar.

Revision ID: 060
Revises: 059
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "060"
down_revision: str | None = "059"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "user_invitation_branches"


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    if TABLE in inspect(bind).get_table_names():
        return  # ya aplicada
    op.create_table(
        TABLE,
        sa.Column("invitation_id", UUID(as_uuid=True), nullable=False),
        sa.Column("branch_id", UUID(as_uuid=True), nullable=False),
        sa.Column("store_id", UUID(as_uuid=True), nullable=False),
        sa.PrimaryKeyConstraint("invitation_id", "branch_id", name="pk_user_invitation_branches"),
        sa.ForeignKeyConstraint(
            ["invitation_id"], ["user_invitations.id"], name="fk_user_invitation_branches_invitation", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["store_id", "branch_id"], ["branches.store_id", "branches.id"], name="fk_user_invitation_branches_branch"
        ),
    )


def downgrade() -> None:
    bind = op.get_bind()
    if TABLE in inspect(bind).get_table_names():
        op.drop_table(TABLE)
