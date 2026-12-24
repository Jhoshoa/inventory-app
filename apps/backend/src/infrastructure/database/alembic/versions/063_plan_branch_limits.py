"""Sucursales incluidas y tope de sucursales en cada plan (Fase 5a, plan de sucursales §14.12)

- `plans.branches_included`: cuántas sucursales activas entran en el precio base (1 = la
  Principal). Las demás se cobran con `extra_branch_price`.
- `plans.branches_max`: tope de sucursales activas cuando el plan trae Multi-sucursal
  (NULL = sin tope). Una fila manual de la tienda (`store_features.limit_value`) lo cambia.

Columnas nuevas con valor por defecto: no cambia el precio de ninguna tienda. Los planes
que ya traen Multi-sucursal quedan con tope 5 (antes no había tope: sucursales sin límite).
Se puede correr dos veces y bajar.

Revision ID: 063
Revises: 062
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect

revision: str = "063"
down_revision: str | None = "062"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DEFAULT_MAX = 5


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    columns = {c["name"] for c in inspect(bind).get_columns("plans")}
    if "branches_included" not in columns:
        op.add_column("plans", sa.Column("branches_included", sa.Integer(), nullable=False, server_default="1"))
    if "branches_max" not in columns:
        op.add_column("plans", sa.Column("branches_max", sa.Integer(), nullable=True))
        # JSON en los dos motores: se mira como texto (las claves son simples, sin comillas raras).
        bind.execute(
            sa.text("UPDATE plans SET branches_max = :max WHERE CAST(features AS TEXT) LIKE '%\"multi_branch\"%' OR code = 'multi_branch'"),
            {"max": DEFAULT_MAX},
        )
    checks = {c["name"] for c in inspect(bind).get_check_constraints("plans")}
    if bind.dialect.name == "postgresql" and "ck_plans_branches" not in checks:
        op.create_check_constraint(
            "ck_plans_branches",
            "plans",
            "branches_included >= 1 AND (branches_max IS NULL OR branches_max >= branches_included)",
        )


def downgrade() -> None:
    bind = op.get_bind()
    columns = {c["name"] for c in inspect(bind).get_columns("plans")}
    checks = {c["name"] for c in inspect(bind).get_check_constraints("plans")}
    if "ck_plans_branches" in checks:
        op.drop_constraint("ck_plans_branches", "plans", type_="check")
    for column in ("branches_max", "branches_included"):
        if column in columns:
            op.drop_column("plans", column)
