"""Cuenta de cobro: billing_charges, billing_charge_lines y billing_payments.in_ledger

Fase 5b (plan de sucursales §14.12.4). Cada cargo (un mes pagado o un ajuste, por ejemplo
la diferencia proporcional de un cambio de plan) guarda **sus líneas tal cual**: si mañana
cambia el precio de un plan, un cargo viejo se sigue entendiendo. El saldo de una tienda es
lo pagado (pagos de la cuenta) menos lo cargado.

- Tablas nuevas y vacías; `billing_payments.in_ledger` (falso para los pagos de antes: no
  entran en el saldo, así nadie aparece debiendo lo que ya pagó).
- Un solo cargo de período vigente por tienda y fecha de inicio (índice único parcial).
- Se puede correr dos veces y bajar.

Revision ID: 064
Revises: 063
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "064"
down_revision: str | None = "063"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CHARGES = "billing_charges"
LINES = "billing_charge_lines"


def _uuid(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, UUID(as_uuid=True), nullable=nullable)


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    inspector = inspect(bind)
    existing = set(inspector.get_table_names())

    if "in_ledger" not in {c["name"] for c in inspector.get_columns("billing_payments")}:
        op.add_column(
            "billing_payments", sa.Column("in_ledger", sa.Boolean(), nullable=False, server_default=sa.false())
        )

    if CHARGES not in existing:
        op.create_table(
            CHARGES,
            _uuid("id"),
            _uuid("store_id"),
            sa.Column("kind", sa.String(20), nullable=False),
            sa.Column("concept", sa.String(200), nullable=False),
            sa.Column("period_start", sa.DateTime(timezone=True)),
            sa.Column("period_end", sa.DateTime(timezone=True)),
            sa.Column("amount", sa.Numeric(12, 2), nullable=False),
            sa.Column("status", sa.String(20), nullable=False, server_default="active"),
            _uuid("source_payment_id", True),
            sa.Column("idempotency_key", sa.String(64)),
            sa.Column("note", sa.Text()),
            sa.Column("created_by_email", sa.String(255), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("voided_at", sa.DateTime(timezone=True)),
            sa.Column("void_reason", sa.Text()),
            sa.PrimaryKeyConstraint("id", name="pk_billing_charges"),
            sa.ForeignKeyConstraint(["store_id"], ["stores.id"], name="fk_billing_charges_store"),
            sa.ForeignKeyConstraint(
                ["source_payment_id"], ["billing_payments.id"], name="fk_billing_charges_source_payment"
            ),
            sa.UniqueConstraint("store_id", "idempotency_key", name="uq_billing_charges_store_key"),
            sa.CheckConstraint("kind IN ('period', 'adjustment')", name="ck_billing_charges_kind"),
            sa.CheckConstraint("status IN ('active', 'void')", name="ck_billing_charges_status"),
            sa.CheckConstraint("amount > 0", name="ck_billing_charges_amount_positive"),
        )
        op.create_index("ix_billing_charges_store_created", CHARGES, ["store_id", "created_at"])
        op.create_index(
            "uq_billing_charges_store_period",
            CHARGES,
            ["store_id", "period_start"],
            unique=True,
            postgresql_where=sa.text("kind = 'period' AND status = 'active'"),
            sqlite_where=sa.text("kind = 'period' AND status = 'active'"),
        )

    if LINES not in existing:
        op.create_table(
            LINES,
            _uuid("id"),
            _uuid("charge_id"),
            sa.Column("position", sa.Integer(), nullable=False),
            sa.Column("kind", sa.String(30), nullable=False),
            sa.Column("concept", sa.String(200), nullable=False),
            sa.Column("quantity", sa.Integer(), nullable=False),
            sa.Column("unit_price", sa.Numeric(12, 2), nullable=False),
            sa.Column("amount", sa.Numeric(12, 2), nullable=False),
            sa.PrimaryKeyConstraint("id", name="pk_billing_charge_lines"),
            sa.ForeignKeyConstraint(
                ["charge_id"], [f"{CHARGES}.id"], name="fk_billing_charge_lines_charge", ondelete="CASCADE"
            ),
            sa.CheckConstraint("quantity > 0", name="ck_billing_charge_lines_quantity_positive"),
        )
        op.create_index("ix_billing_charge_lines_charge", LINES, ["charge_id", "position"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = inspect(bind)
    existing = set(inspector.get_table_names())
    for table in (LINES, CHARGES):
        if table in existing:
            op.drop_table(table)
    if "in_ledger" in {c["name"] for c in inspector.get_columns("billing_payments")}:
        op.drop_column("billing_payments", "in_ledger")
