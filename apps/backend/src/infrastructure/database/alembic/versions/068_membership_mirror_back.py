"""Fase 6b: las personas se escriben en memberships y un trigger las copia de vuelta a users

Plan de sucursales §14.13. Desde la 6b el registro, las invitaciones, los roles y las bajas
escriben **solo** `memberships`. Este trigger copia la membresía de vuelta a
`users.store_id`, `role` e `is_active` en la misma sentencia, para que el código anterior
siga funcionando si se vuelve atrás y la conciliación siga comparando.

Copia **solo si la persona está en un único negocio**: es la misma regla que seguía la app
(con varios negocios `users.role`/`is_active` quedan como estaban; si se copiara la baja de
un negocio a `users.is_active`, el código anterior la sacaría de todos).

El trigger de la 058 (de `users` a `memberships`) se queda: los dos escriben solo si cambió
y este no corre desde otro trigger (`pg_trigger_depth()`), así que no hay bucle. Ninguna
tabla ni columna cambia.

Revision ID: 068
Revises: 067
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "068"
down_revision: str | None = "067"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Copia fija (una migración no importa los modelos).
FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION public.mirror_membership_back() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF pg_trigger_depth() > 1 THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE'
       AND NEW.role IS NOT DISTINCT FROM OLD.role
       AND NEW.is_active IS NOT DISTINCT FROM OLD.is_active THEN
        RETURN NULL;
    END IF;
    IF (SELECT COUNT(*) FROM memberships WHERE user_id = NEW.user_id) <> 1 THEN
        RETURN NULL;
    END IF;
    UPDATE users SET store_id = NEW.store_id, role = NEW.role, is_active = NEW.is_active
    WHERE id = NEW.user_id
      AND (store_id IS DISTINCT FROM NEW.store_id
           OR role IS DISTINCT FROM NEW.role
           OR is_active IS DISTINCT FROM NEW.is_active);
    RETURN NULL;
END
$$;
"""
TRIGGER = "trg_memberships_mirror_back"


def _count(bind, sql: str) -> int:
    return int(bind.execute(sa.text(sql)).scalar() or 0)


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return  # SQLite (tests): los triggers los crea create_all (membership_model.py).
    bind.execute(sa.text("SET LOCAL lock_timeout = '15s'"))
    bind.execute(sa.text(FUNCTION_SQL))
    bind.execute(sa.text("REVOKE ALL ON FUNCTION public.mirror_membership_back() FROM PUBLIC"))
    for role in ("anon", "authenticated"):
        if _count(bind, f"SELECT COUNT(*) FROM pg_roles WHERE rolname = '{role}'"):
            bind.execute(sa.text(f'REVOKE ALL ON FUNCTION public.mirror_membership_back() FROM "{role}"'))
    bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {TRIGGER} ON memberships"))
    bind.execute(
        sa.text(
            f"CREATE TRIGGER {TRIGGER} AFTER INSERT OR UPDATE OF role, is_active ON memberships "
            "FOR EACH ROW EXECUTE FUNCTION public.mirror_membership_back()"
        )
    )
    # Los dos lados tienen que estar iguales antes de escribir por el camino nuevo: persona
    # con negocio y su membresía ahí, con el mismo rol y estado (si está en uno solo), y su
    # negocio de siempre = su membresía más antigua (de ahí sale ahora).
    problems = {
        "sin membresía": "SELECT COUNT(*) FROM users u WHERE u.store_id IS NOT NULL AND NOT EXISTS "
        "(SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.store_id = u.store_id)",
        "rol o estado distinto": "SELECT COUNT(*) FROM users u JOIN memberships m ON m.user_id = u.id AND m.store_id = u.store_id "
        "WHERE (m.role <> CASE WHEN u.role IN ('owner', 'manager', 'cashier') THEN u.role ELSE 'cashier' END "
        "OR m.is_active <> COALESCE(u.is_active, true)) "
        "AND (SELECT COUNT(*) FROM memberships o WHERE o.user_id = u.id) = 1",
        "negocio de siempre distinto": "SELECT COUNT(*) FROM users u WHERE u.store_id IS NOT NULL AND u.store_id <> "
        "(SELECT m.store_id FROM memberships m WHERE m.user_id = u.id ORDER BY m.created_at, m.store_id LIMIT 1)",
    }
    found = {name: _count(bind, sql) for name, sql in problems.items()}
    if any(found.values()):
        detail = ", ".join(f"{name}: {count}" for name, count in found.items() if count)
        raise RuntimeError(f"068: personas que no cuadran ({detail}); correr reconcile_memberships; no se aplica nada")


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    bind.execute(sa.text(f"DROP TRIGGER IF EXISTS {TRIGGER} ON memberships"))
    bind.execute(sa.text("DROP FUNCTION IF EXISTS public.mirror_membership_back()"))
