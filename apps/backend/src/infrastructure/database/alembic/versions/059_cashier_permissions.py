"""Permisos extra del cajero: stores.cashier_permissions

Lista de permisos limitados que el dueño le da al Cajero en Configuración → Personas
(hoy solo "sales.void_own": anular sus propias ventas del día de caja abierto). Vacía
para todas las tiendas: nadie gana permisos con la migración.

Solo agrega una columna con valor por defecto (sin reescribir filas en Postgres 11+);
se puede repetir y bajar.

Revision ID: 059
Revises: 058
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "059"
down_revision: str | None = "058"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _has_column(bind) -> bool:
    return "cashier_permissions" in {c["name"] for c in inspect(bind).get_columns("stores")}


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    if _has_column(bind):
        return  # ya aplicada (p. ej. un reinicio a mitad): no se toca lo que el dueño eligió
    with op.batch_alter_table("stores") as batch:
        batch.add_column(sa.Column("cashier_permissions", sa.JSON(), nullable=False, server_default="[]"))
    granted = bind.execute(
        sa.text("SELECT COUNT(*) FROM stores WHERE CAST(cashier_permissions AS TEXT) <> '[]'")
    ).scalar()
    if granted:
        raise RuntimeError(f"059: {granted} tiendas quedaron con permisos de cajero; no se aplica nada")


def downgrade() -> None:
    bind = op.get_bind()
    if _has_column(bind):
        with op.batch_alter_table("stores") as batch:
            batch.drop_column("cashier_permissions")
