"""Búsqueda de productos sin acentos: extensión `unaccent`

"cafe" tiene que encontrar "Café" y "nandu" a "Ñandú" (lista de productos, Vender y
catálogo), como ya hace la búsqueda sin conexión del web. El filtro es
`unaccent(lower(col)) LIKE unaccent(lower(:q))` (`infrastructure/database/text_search.py`).

- Crea una extensión. `unaccent` es "trusted" desde Postgres 13: la puede crear
  cualquier usuario con permiso CREATE en la base, sin ser superusuario. Si el usuario
  de la API no lo tiene, el dueño la crea a mano antes (`CREATE EXTENSION unaccent`) y
  esta migración no hace nada.
- Sin índice: `LIKE '%texto%'` no usa un índice btree (haría falta pg_trgm), y la
  búsqueda ya filtra por tienda.
- Solo Postgres; en SQLite la función `fold` se registra en cada conexión.
- Se puede correr dos veces y bajar.

Revision ID: 071
Revises: 070
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "071"
down_revision: str | None = "070"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("CREATE EXTENSION IF NOT EXISTS unaccent"))


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("DROP EXTENSION IF EXISTS unaccent"))
