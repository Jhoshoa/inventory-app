"""Membresías con escritura doble y autor de la venta sin conexión (plan de sucursales §3.5, §7)

- memberships: una persona en un negocio, con rol (owner | manager | cashier) y activa o
  no. UNIQUE (user_id, store_id). Se crea una por cada persona con negocio, copiando
  users.store_id, role e is_active.
- membership_branches: en qué sucursales trabaja un Encargado o un Cajero (el Dueño ve
  todas, sin filas). Los cajeros de hoy quedan en la Principal. Clave compuesta: la
  membresía y la sucursal son del mismo negocio.
- Escritura doble con un trigger (solo Postgres): cada cambio de users.store_id, role o
  is_active se copia a la membresía en la misma sentencia. El código no cambia de dónde
  escribe; el anterior (si se vuelve atrás) también queda cubierto.
- sales.synced_by_user_id: quién envió una venta sin conexión cuando no es quien la hizo.

Seguridad: una sola transacción, se puede correr dos veces y se verifica a sí misma al
final; si algo no cuadra, aborta y no queda nada. No cambia ni borra datos existentes.

Revision ID: 058
Revises: 057
Create Date: 2026-12-23
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op
from sqlalchemy import inspect
from sqlalchemy.dialects.postgresql import UUID

revision: str = "058"
down_revision: str | None = "057"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Copia fija (una migración no importa los modelos: cambian con el tiempo).
_ROLE = "CASE WHEN NEW.role IN ('owner', 'manager', 'cashier') THEN NEW.role ELSE 'cashier' END"
MIRROR_FUNCTION_SQL = f"""
CREATE OR REPLACE FUNCTION public.mirror_membership() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'UPDATE'
       AND NEW.store_id IS NOT DISTINCT FROM OLD.store_id
       AND NEW.role IS NOT DISTINCT FROM OLD.role
       AND NEW.is_active IS NOT DISTINCT FROM OLD.is_active THEN
        RETURN NULL;
    END IF;
    -- Cambió de negocio (hoy no pasa): la membresía anterior queda inactiva, no se borra.
    IF TG_OP = 'UPDATE' AND OLD.store_id IS NOT NULL AND OLD.store_id IS DISTINCT FROM NEW.store_id THEN
        UPDATE memberships SET is_active = false, updated_at = now()
        WHERE user_id = NEW.id AND store_id = OLD.store_id AND is_active;
    END IF;
    IF NEW.store_id IS NULL THEN
        RETURN NULL;
    END IF;
    INSERT INTO memberships (id, user_id, store_id, role, is_active, created_at, updated_at)
    VALUES (gen_random_uuid(), NEW.id, NEW.store_id, {_ROLE}, COALESCE(NEW.is_active, true), now(), now())
    ON CONFLICT (user_id, store_id) DO UPDATE
        SET role = EXCLUDED.role, is_active = EXCLUDED.is_active, updated_at = now()
        WHERE memberships.role IS DISTINCT FROM EXCLUDED.role
           OR memberships.is_active IS DISTINCT FROM EXCLUDED.is_active;
    INSERT INTO membership_branches (membership_id, branch_id, store_id)
    SELECT m.id, b.id, m.store_id
    FROM memberships m JOIN branches b ON b.store_id = m.store_id AND b.is_primary
    WHERE m.user_id = NEW.id AND m.store_id = NEW.store_id AND {_ROLE} <> 'owner'
      AND NOT EXISTS (SELECT 1 FROM membership_branches mb WHERE mb.membership_id = m.id);
    RETURN NULL;
END
$$;
"""
TRIGGER = "trg_users_mirror_membership"

COPY_MEMBERSHIPS_SQL = """
INSERT INTO memberships (id, user_id, store_id, role, is_active, created_at, updated_at)
SELECT gen_random_uuid(), u.id, u.store_id, COALESCE(u.role, 'cashier'), COALESCE(u.is_active, true),
       COALESCE(u.created_at, now()), now()
FROM users u
WHERE u.store_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.store_id = u.store_id)
"""

COPY_BRANCHES_SQL = """
INSERT INTO membership_branches (membership_id, branch_id, store_id)
SELECT m.id, b.id, m.store_id
FROM memberships m JOIN branches b ON b.store_id = m.store_id AND b.is_primary
WHERE m.role <> 'owner'
  AND NOT EXISTS (SELECT 1 FROM membership_branches mb WHERE mb.membership_id = m.id)
"""


def _copy_without_pg(bind) -> None:
    """Lo mismo que COPY_*_SQL donde no hay gen_random_uuid (SQLite local)."""
    now = datetime.now(UTC)
    users = bind.execute(
        sa.text(
            "SELECT u.id, u.store_id, COALESCE(u.role, 'cashier'), COALESCE(u.is_active, 1) FROM users u "
            "WHERE u.store_id IS NOT NULL AND NOT EXISTS "
            "(SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.store_id = u.store_id)"
        )
    ).all()
    for user_id, store_id, role, is_active in users:
        bind.execute(
            sa.text(
                "INSERT INTO memberships (id, user_id, store_id, role, is_active, created_at, updated_at) "
                "VALUES (:id, :user_id, :store_id, :role, :is_active, :now, :now)"
            ),
            {"id": str(uuid.uuid4()), "user_id": user_id, "store_id": store_id, "role": role,
             "is_active": bool(is_active), "now": now},
        )
    bind.execute(sa.text(COPY_BRANCHES_SQL))


def _count(bind, sql: str) -> int:
    return int(bind.execute(sa.text(sql)).scalar() or 0)


def _check_before(bind) -> None:
    unknown = _count(
        bind,
        "SELECT COUNT(*) FROM users WHERE store_id IS NOT NULL "
        "AND COALESCE(role, 'cashier') NOT IN ('owner', 'manager', 'cashier')",
    )
    if unknown:
        raise RuntimeError(f"058: {unknown} personas con un rol desconocido; no se aplica nada")


def _create_tables(bind) -> None:
    insp = inspect(bind)
    if not insp.has_table("memberships"):
        op.create_table(
            "memberships",
            sa.Column("id", UUID(as_uuid=True), primary_key=True),
            sa.Column("user_id", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("store_id", UUID(as_uuid=True), sa.ForeignKey("stores.id"), nullable=False),
            sa.Column("role", sa.String(20), nullable=False, server_default="cashier"),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("user_id", "store_id", name="uq_memberships_user_store"),
            sa.UniqueConstraint("store_id", "id", name="uq_memberships_store_id_id"),
            sa.CheckConstraint("role IN ('owner', 'manager', 'cashier')", name="ck_memberships_role"),
        )
        op.create_index("ix_memberships_store", "memberships", ["store_id"])
    if not insp.has_table("membership_branches"):
        op.create_table(
            "membership_branches",
            sa.Column("membership_id", UUID(as_uuid=True), primary_key=True),
            sa.Column("branch_id", UUID(as_uuid=True), primary_key=True),
            sa.Column("store_id", UUID(as_uuid=True), nullable=False),
            sa.ForeignKeyConstraint(
                ["store_id", "membership_id"],
                ["memberships.store_id", "memberships.id"],
                name="fk_membership_branches_membership",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["store_id", "branch_id"], ["branches.store_id", "branches.id"], name="fk_membership_branches_branch"
            ),
        )
    if "synced_by_user_id" not in {c["name"] for c in insp.get_columns("sales")}:
        with op.batch_alter_table("sales") as batch:
            batch.add_column(sa.Column("synced_by_user_id", UUID(as_uuid=True), nullable=True))
            batch.create_foreign_key("fk_sales_synced_by_user", "users", ["synced_by_user_id"], ["id"])


def _install_trigger(bind) -> None:
    bind.execute(sa.text(MIRROR_FUNCTION_SQL))
    bind.execute(sa.text("REVOKE ALL ON FUNCTION public.mirror_membership() FROM PUBLIC"))
    for role in ("anon", "authenticated"):
        if _count(bind, f"SELECT COUNT(*) FROM pg_roles WHERE rolname = '{role}'"):
            bind.execute(sa.text(f'REVOKE ALL ON FUNCTION public.mirror_membership() FROM "{role}"'))
    bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {TRIGGER} ON users"))
    bind.execute(
        sa.text(
            f"CREATE TRIGGER {TRIGGER} AFTER INSERT OR UPDATE OF store_id, role, is_active ON users "
            "FOR EACH ROW EXECUTE FUNCTION public.mirror_membership()"
        )
    )


def _verify(bind, users_before: int) -> None:
    problems: list[str] = []
    users_after = _count(bind, "SELECT COUNT(*) FROM users")
    if users_after != users_before:
        problems.append(f"users: {users_before} filas antes y {users_after} después")
    missing = _count(
        bind,
        "SELECT COUNT(*) FROM users u WHERE u.store_id IS NOT NULL AND NOT EXISTS "
        "(SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.store_id = u.store_id)",
    )
    if missing:
        problems.append(f"{missing} personas sin su membresía")
    different = _count(
        bind,
        "SELECT COUNT(*) FROM users u JOIN memberships m ON m.user_id = u.id AND m.store_id = u.store_id "
        "WHERE m.role <> COALESCE(u.role, 'cashier') OR m.is_active <> COALESCE(u.is_active, true)",
    )
    if different:
        problems.append(f"{different} membresías con otro rol o estado")
    without_branch = _count(
        bind,
        "SELECT COUNT(*) FROM memberships m WHERE m.role <> 'owner' AND NOT EXISTS "
        "(SELECT 1 FROM membership_branches mb WHERE mb.membership_id = m.id)",
    )
    if without_branch:
        problems.append(f"{without_branch} cajeros sin sucursal")
    owners_lost = _count(
        bind,
        "SELECT COUNT(DISTINCT u.store_id) FROM users u WHERE u.role = 'owner' AND COALESCE(u.is_active, true) "
        "AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.store_id = u.store_id AND m.role = 'owner' AND m.is_active)",
    )
    if owners_lost:
        problems.append(f"{owners_lost} negocios perdieron su dueño activo")
    if problems:
        raise RuntimeError("058: la verificación falló, no se aplica nada: " + "; ".join(problems))


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    if is_pg:
        bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
        # Nadie cambia personas entre la copia y el trigger (un registro espera < 1 s).
        bind.execute(sa.text("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE"))

    _check_before(bind)
    users_before = _count(bind, "SELECT COUNT(*) FROM users")
    _create_tables(bind)
    if is_pg:
        _install_trigger(bind)
        bind.execute(sa.text(COPY_MEMBERSHIPS_SQL))
        bind.execute(sa.text(COPY_BRANCHES_SQL))
    else:
        _copy_without_pg(bind)
    _verify(bind, users_before)


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {TRIGGER} ON users"))
        bind.execute(sa.text("DROP FUNCTION IF EXISTS public.mirror_membership()"))
    insp = inspect(bind)
    # users sigue al día (escritura doble): bajar no pierde nada mientras cada persona esté
    # en un solo negocio. Con personas en varios negocios (Fase 2), sí: se niega.
    if insp.has_table("memberships"):
        several = _count(
            bind, "SELECT COUNT(*) FROM (SELECT user_id FROM memberships GROUP BY user_id HAVING COUNT(*) > 1) s"
        )
        if several:
            raise RuntimeError("058: no se puede bajar: hay personas en varios negocios")
    if "synced_by_user_id" in {c["name"] for c in insp.get_columns("sales")}:
        with op.batch_alter_table("sales") as batch:
            batch.drop_constraint("fk_sales_synced_by_user", type_="foreignkey")
            batch.drop_column("synced_by_user_id")
    if insp.has_table("membership_branches"):
        op.drop_table("membership_branches")
    if insp.has_table("memberships"):
        op.drop_index("ix_memberships_store", table_name="memberships")
        op.drop_table("memberships")
