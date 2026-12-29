"""Dónde se guardan las fotos de cada tienda: Cloudinary o Cloudflare R2

- `stores.photo_provider` (texto, puede ser NULL): "cloudinary", "r2" o NULL. NULL usa
  PHOTO_PROVIDER_DEFAULT.
- Las tiendas que ya existen quedan fijas en "cloudinary": aunque el valor por defecto pase
  a "r2", sus fotos siguen yendo a Cloudinary hasta que se cambie desde Plataforma.
- No mueve ni toca ninguna foto. Se puede correr dos veces y bajar.

Revision ID: 074
Revises: 073
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "074"
down_revision: str | None = "073"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMN = "photo_provider"


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    existing = {c["name"] for c in inspect(bind).get_columns("stores")}
    if COLUMN not in existing:
        op.add_column("stores", sa.Column(COLUMN, sa.String(20), nullable=True))
        bind.execute(sa.text("UPDATE stores SET photo_provider = 'cloudinary' WHERE photo_provider IS NULL"))


def downgrade() -> None:
    existing = {c["name"] for c in inspect(op.get_bind()).get_columns("stores")}
    if COLUMN in existing:
        op.drop_column("stores", COLUMN)
