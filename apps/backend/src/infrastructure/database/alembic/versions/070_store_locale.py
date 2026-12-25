"""País, moneda y formato de cada negocio (plan Internacional, fase I1)

`docs/internacional/PLAN.md` §4.1. Tres columnas en `stores` con valor por defecto
boliviano: las tiendas que ya existen quedan `BO` / `BOB` / `es-BO` (con su
`America/La_Paz` de siempre) y no notan nada.

- `CHECK` solo de formato (`^[A-Z]{2}$`, `^[A-Z]{3}$`); la lista de países y monedas
  permitidas vive en código (`domain/entities/countries.py`), para sumar un país sin migrar.
- En Postgres 11+ agregar una columna con valor por defecto constante no reescribe la tabla.
- Se puede correr dos veces y bajar.

Revision ID: 070
Revises: 069
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "070"
down_revision: str | None = "069"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS = (
    ("country", sa.String(2), "BO"),
    ("currency", sa.String(3), "BOB"),
    ("locale", sa.String(10), "es-BO"),
)
CHECKS = {
    "ck_stores_country_format": "country ~ '^[A-Z]{2}$'",
    "ck_stores_currency_format": "currency ~ '^[A-Z]{3}$'",
}


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    inspector = inspect(bind)
    existing = {c["name"] for c in inspector.get_columns("stores")}
    for name, type_, default in COLUMNS:
        if name not in existing:
            op.add_column("stores", sa.Column(name, type_, nullable=False, server_default=default))
    if bind.dialect.name == "postgresql":
        checks = {c["name"] for c in inspector.get_check_constraints("stores")}
        for name, condition in CHECKS.items():
            if name not in checks:
                op.create_check_constraint(name, "stores", condition)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = inspect(bind)
    if bind.dialect.name == "postgresql":
        checks = {c["name"] for c in inspector.get_check_constraints("stores")}
        for name in CHECKS:
            if name in checks:
                op.drop_constraint(name, "stores", type_="check")
    existing = {c["name"] for c in inspector.get_columns("stores")}
    for name, _, _ in reversed(COLUMNS):
        if name in existing:
            op.drop_column("stores", name)
