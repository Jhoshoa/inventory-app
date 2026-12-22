"""stores.grace_ends_at (fin de la gracia por pago vencido, extendible por el admin)

Revision ID: 044
Revises: 043
Create Date: 2026-12-22

Antes el fin de la gracia se calculaba como grace_period_started_at +
GRACE_PERIOD_DAYS y no se podia extender. Las tiendas que ya estaban en mora
guardan ese mismo calculo, asi su fecha no cambia: con los 15 dias que tenian
(el valor por defecto de antes), o con GRACE_PERIOD_DAYS si estaba configurado.
"""

import os
from collections.abc import Sequence
from datetime import timedelta

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "044"
down_revision: str | None = "043"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _has_column(table: str, name: str) -> bool:
    return any(column["name"] == name for column in inspect(op.get_bind()).get_columns(table))


def upgrade() -> None:
    if _has_column("stores", "grace_ends_at"):
        return
    op.add_column("stores", sa.Column("grace_ends_at", sa.DateTime(timezone=True), nullable=True))

    # No se usa settings: el nuevo valor por defecto (7) no debe acortar una gracia ya dada.
    days = int(os.getenv("GRACE_PERIOD_DAYS", "15"))
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            "SELECT id, grace_period_started_at FROM stores "
            "WHERE subscription_status = 'past_due' AND grace_period_started_at IS NOT NULL"
        )
    ).fetchall()
    for store_id, started in rows:
        bind.execute(
            sa.text("UPDATE stores SET grace_ends_at = :ends WHERE id = :id"),
            {"ends": started + timedelta(days=days), "id": store_id},
        )


def downgrade() -> None:
    if _has_column("stores", "grace_ends_at"):
        op.drop_column("stores", "grace_ends_at")
