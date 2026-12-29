"""SKU para productos sin categoría: contador por tienda

- `stores.generic_sku_next_number` (entero, 1 por defecto): de aquí sale PRD000001,
  PRD000002... cuando se crea un producto sin categoría y sin SKU escrito.
- Solo agrega una columna con un valor fijo por defecto (en Postgres 11+ no reescribe la
  tabla). No toca productos existentes. Se puede correr dos veces y bajar.

Revision ID: 073
Revises: 072
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "073"
down_revision: str | None = "072"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMN = "generic_sku_next_number"


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    existing = {c["name"] for c in inspect(bind).get_columns("stores")}
    if COLUMN not in existing:
        op.add_column("stores", sa.Column(COLUMN, sa.Integer(), nullable=False, server_default="1"))


def downgrade() -> None:
    existing = {c["name"] for c in inspect(op.get_bind()).get_columns("stores")}
    if COLUMN in existing:
        op.drop_column("stores", COLUMN)
