"""Complementos con precio (Fase 5d): feature_prices y store_features.charged

Plan de sucursales §14.12.2 y §14.12.9. Una función del catálogo puede tener un precio al
mes como complemento. Una tienda lo paga solo si el admin marcó su fila manual como
"cobrada" (`charged`): nada se cobra solo por existir el precio, y las pruebas (filas con
fecha de fin, 5b) siguen gratis.

- Tabla nueva vacía; columna con valor por defecto falso (ninguna tienda cambia de monto).
- Se puede correr dos veces y bajar.

Revision ID: 066
Revises: 065
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "066"
down_revision: str | None = "065"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    inspector = inspect(bind)
    if "feature_prices" not in set(inspector.get_table_names()):
        op.create_table(
            "feature_prices",
            sa.Column("feature_key", sa.String(40), nullable=False),
            sa.Column("monthly_price", sa.Numeric(12, 2), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_by_email", sa.String(255), nullable=False),
            sa.PrimaryKeyConstraint("feature_key", name="pk_feature_prices"),
            sa.CheckConstraint("monthly_price > 0", name="ck_feature_prices_positive"),
        )
    if "charged" not in {c["name"] for c in inspector.get_columns("store_features")}:
        op.add_column("store_features", sa.Column("charged", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    inspector = inspect(op.get_bind())
    if "charged" in {c["name"] for c in inspector.get_columns("store_features")}:
        op.drop_column("store_features", "charged")
    if "feature_prices" in set(inspector.get_table_names()):
        op.drop_table("feature_prices")
