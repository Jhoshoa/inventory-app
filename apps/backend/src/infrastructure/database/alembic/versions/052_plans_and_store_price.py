"""plans y precio por tienda: plan_code, custom_price (PLAN de plataforma §6.6)

Cambiar el precio de un plan agrega una fila "vigente desde". Se cargan los dos
planes del catalogo (mockup P6): Estandar Bs 70 y Multi-sucursal Bs 100 + Bs 25
por sucursal extra (todavia no a la venta). Los precios se cambian en
Plataforma > Planes y precios.

Revision ID: 052
Revises: 051
Create Date: 2026-12-22
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "052"
down_revision: str | None = "051"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SEED_FROM = datetime(2026, 1, 1, 4, tzinfo=UTC)  # 1/1/2026 00:00 en Bolivia


def upgrade() -> None:
    bind = op.get_bind()
    if not inspect(bind).has_table("plans"):
        plans = op.create_table(
            "plans",
            sa.Column("id", UUID(as_uuid=True), primary_key=True),
            sa.Column("code", sa.String(40), nullable=False),
            sa.Column("name", sa.String(80), nullable=False),
            sa.Column("monthly_price", sa.Numeric(12, 2), nullable=False),
            sa.Column("extra_branch_price", sa.Numeric(12, 2), nullable=True),
            sa.Column("currency", sa.String(3), nullable=False, server_default="BOB"),
            sa.Column("is_public", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("effective_from", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("created_by_email", sa.String(255), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("code", "effective_from", name="uq_plans_code_effective_from"),
            sa.CheckConstraint("monthly_price >= 0", name="ck_plans_price_not_negative"),
        )
        op.create_index("ix_plans_code", "plans", ["code"])
        op.bulk_insert(
            plans,
            [
                {
                    "id": uuid.uuid4(),
                    "code": "standard",
                    "name": "Estándar",
                    "monthly_price": 70,
                    "extra_branch_price": None,
                    "currency": "BOB",
                    "is_public": True,
                    "description": "Todo lo de hoy · 1 sucursal",
                    "effective_from": SEED_FROM,
                    "created_by_email": "system",
                },
                {
                    "id": uuid.uuid4(),
                    "code": "multi_branch",
                    "name": "Multi-sucursal",
                    "monthly_price": 100,
                    "extra_branch_price": 25,
                    "currency": "BOB",
                    "is_public": False,
                    "description": "Varias sucursales, transferencias y encargado",
                    "effective_from": SEED_FROM,
                    "created_by_email": "system",
                },
            ],
        )

    columns = {c["name"] for c in inspect(bind).get_columns("stores")}
    if "plan_code" not in columns:
        op.add_column("stores", sa.Column("plan_code", sa.String(40), nullable=False, server_default="standard"))
    if "custom_price" not in columns:
        op.add_column("stores", sa.Column("custom_price", sa.Numeric(12, 2), nullable=True))
    if "custom_price_reason" not in columns:
        op.add_column("stores", sa.Column("custom_price_reason", sa.Text(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    columns = {c["name"] for c in inspect(bind).get_columns("stores")}
    for name in ("custom_price_reason", "custom_price", "plan_code"):
        if name in columns:
            op.drop_column("stores", name)
    if inspect(bind).has_table("plans"):
        op.drop_table("plans")
