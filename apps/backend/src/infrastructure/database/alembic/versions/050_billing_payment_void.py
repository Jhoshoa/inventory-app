"""billing_payments: metodo, nota interna, estado y datos para anular un pago

Los pagos existentes quedan "confirmed" y sin foto previa (no se pueden anular;
la app lo explica).

Revision ID: 050
Revises: 049
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision: str = "050"
down_revision: str | None = "049"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS = (
    sa.Column("method", sa.String(20), nullable=True),
    sa.Column("internal_note", sa.Text(), nullable=True),
    sa.Column("status", sa.String(20), nullable=False, server_default="confirmed"),
    sa.Column("previous_next_billing_date", sa.DateTime(timezone=True), nullable=True),
    sa.Column("previous_state", JSONB, nullable=True),
    sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
    sa.Column("voided_by", UUID(as_uuid=True), nullable=True),
    sa.Column("voided_by_email", sa.String(255), nullable=True),
    sa.Column("void_reason", sa.Text(), nullable=True),
)


def _columns() -> set[str]:
    return {c["name"] for c in inspect(op.get_bind()).get_columns("billing_payments")}


def upgrade() -> None:
    existing = _columns()
    for column in COLUMNS:
        if column.name not in existing:
            op.add_column("billing_payments", column.copy())
    if "status" not in existing:
        op.create_check_constraint(
            "ck_billing_payments_status", "billing_payments", "status IN ('confirmed', 'voided')"
        )


def downgrade() -> None:
    existing = _columns()
    if "status" in existing:
        op.drop_constraint("ck_billing_payments_status", "billing_payments", type_="check")
    for column in reversed(COLUMNS):
        if column.name in existing:
            op.drop_column("billing_payments", column.name)
