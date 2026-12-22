"""platform_audit_log: acciones del personal de la plataforma, solo se agrega

En Postgres un trigger rechaza UPDATE y DELETE: ni la app ni un error pueden
reescribir el registro.

Revision ID: 048
Revises: 047
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision: str = "048"
down_revision: str | None = "047"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    if inspect(bind).has_table("platform_audit_log"):
        return
    op.create_table(
        "platform_audit_log",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("actor_id", UUID(as_uuid=True), nullable=False),
        sa.Column("actor_email", sa.String(255), nullable=False),
        sa.Column("action", sa.String(60), nullable=False),
        sa.Column("store_id", UUID(as_uuid=True), nullable=True),
        sa.Column("before", JSONB, nullable=True),
        sa.Column("after", JSONB, nullable=True),
        sa.Column("reason", sa.Text, nullable=True),
        sa.Column("ip", sa.String(64), nullable=True),
        sa.Column("user_agent", sa.String(300), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_platform_audit_log_store_created", "platform_audit_log", ["store_id", "created_at"])
    op.create_index("ix_platform_audit_log_created", "platform_audit_log", ["created_at"])
    if bind.dialect.name == "postgresql":
        op.execute(
            """
            CREATE FUNCTION platform_audit_log_append_only() RETURNS trigger AS $$
            BEGIN
                RAISE EXCEPTION 'platform_audit_log solo admite INSERT';
            END;
            $$ LANGUAGE plpgsql
            """
        )
        op.execute(
            """
            CREATE TRIGGER platform_audit_log_append_only
            BEFORE UPDATE OR DELETE ON platform_audit_log
            FOR EACH ROW EXECUTE FUNCTION platform_audit_log_append_only()
            """
        )


def downgrade() -> None:
    bind = op.get_bind()
    if not inspect(bind).has_table("platform_audit_log"):
        return
    if bind.dialect.name == "postgresql":
        op.execute("DROP TRIGGER IF EXISTS platform_audit_log_append_only ON platform_audit_log")
        op.execute("DROP FUNCTION IF EXISTS platform_audit_log_append_only()")
    op.drop_table("platform_audit_log")
