"""Cargas de stock por CSV: stock_loads

Cada carga aplicada deja una fila con la clave de su revisión y la huella del contenido.
Sirve para dos cosas (plan de sucursales §14.11, 4c):

- **Reintento seguro**: si se corta la conexión después de cargar y se vuelve a tocar
  "Sumar", la misma clave no suma dos veces (clave primaria; dos peticiones a la vez: la
  segunda espera a la primera y no hace nada).
- **Aviso de archivo repetido**: el mismo contenido en la misma sucursal hace poco pide
  confirmar antes de sumar otra vez.

Tabla nueva y vacía: no toca filas existentes ni otras tablas. Se puede correr dos veces y
bajar.

Revision ID: 062
Revises: 061
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "062"
down_revision: str | None = "061"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

LOADS = "stock_loads"


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    if LOADS in set(inspect(bind).get_table_names()):
        return
    op.create_table(
        LOADS,
        sa.Column("id", UUID(as_uuid=True), nullable=False),
        sa.Column("store_id", UUID(as_uuid=True), nullable=False),
        sa.Column("branch_id", UUID(as_uuid=True), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("rows", sa.Integer(), nullable=False),
        sa.Column("units", sa.Integer(), nullable=False),
        sa.Column("created_by_user_id", UUID(as_uuid=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_stock_loads"),
        sa.ForeignKeyConstraint(["store_id"], ["stores.id"], name="fk_stock_loads_store"),
        sa.ForeignKeyConstraint(
            ["store_id", "branch_id"], ["branches.store_id", "branches.id"], name="fk_stock_loads_branch"
        ),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], name="fk_stock_loads_created_by"),
        sa.CheckConstraint("rows > 0 AND units > 0", name="ck_stock_loads_positive"),
    )
    op.create_index("ix_stock_loads_branch_hash", LOADS, ["store_id", "branch_id", "content_hash", "created_at"])


def downgrade() -> None:
    bind = op.get_bind()
    if LOADS in set(inspect(bind).get_table_names()):
        op.drop_table(LOADS)
