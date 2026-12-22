"""stores.billing_exempt (+ motivo): tiendas sin cobro, en lugar de la fecha 2099

Las tiendas con next_billing_date desde 2099 pasan a exentas. La fecha no se
toca, asi bajar la migracion las deja como estaban.

Revision ID: 049
Revises: 048
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "049"
down_revision: str | None = "048"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _columns() -> set[str]:
    return {c["name"] for c in inspect(op.get_bind()).get_columns("stores")}


def upgrade() -> None:
    columns = _columns()
    if "billing_exempt" not in columns:
        op.add_column(
            "stores", sa.Column("billing_exempt", sa.Boolean(), nullable=False, server_default=sa.false())
        )
    if "billing_exempt_reason" not in columns:
        op.add_column("stores", sa.Column("billing_exempt_reason", sa.Text(), nullable=True))
    op.execute(
        """
        UPDATE stores
        SET billing_exempt = true,
            billing_exempt_reason = 'Migrado: tenia fecha de cobro en 2099'
        WHERE next_billing_date >= '2099-01-01' AND billing_exempt = false
        """
    )


def downgrade() -> None:
    columns = _columns()
    if "billing_exempt_reason" in columns:
        op.drop_column("stores", "billing_exempt_reason")
    if "billing_exempt" in columns:
        op.drop_column("stores", "billing_exempt")
