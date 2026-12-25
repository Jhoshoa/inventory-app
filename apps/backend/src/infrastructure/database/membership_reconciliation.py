"""Conciliación de las membresías (plan de sucursales §8.1, paso 3; Fase 1c).

Revisa las reglas de `memberships`: toda cuenta de un negocio tiene membresía, un Cajero o
Encargado trabaja en alguna sucursal y todo negocio tiene un dueño activo. Todo debe dar
0. Si algo no cuadra **solo avisa** (log): no corrige.

Desde la Fase 6c (`users.store_id`/`role` borrados, migración 069) ya no hay lo viejo con
qué comparar: `missing_membership`, `different_from_user` y `home_store_differs` se
cambiaron por `account_without_membership`.
Lo usan el trabajo diario (`scheduler.py`), el ensayo con el backup y
`python -m scripts.reconcile_memberships`.
"""

from typing import Any

from src.infrastructure.database.reconciliation import log_report, run_checks

# nombre → SQL que devuelve los ids (de personas o negocios) con el problema.
CHECKS: dict[str, str] = {
    # Cuenta que no es del personal de la plataforma y no está en ningún negocio: no
    # podría entrar a ninguno (el registro y las invitaciones siempre crean la membresía).
    "account_without_membership": (
        "SELECT u.id FROM users u WHERE u.platform_role IS NULL AND NOT EXISTS "
        "(SELECT 1 FROM memberships m WHERE m.user_id = u.id)"
    ),
    # Cajero o Encargado sin ninguna sucursal: no podría vender en ninguna.
    "non_owner_without_branch": (
        "SELECT m.user_id FROM memberships m WHERE m.role <> 'owner' AND NOT EXISTS "
        "(SELECT 1 FROM membership_branches mb WHERE mb.membership_id = m.id)"
    ),
    # Negocio con personas pero sin ningún dueño activo (regla de siempre, ahora en memberships).
    "store_without_active_owner": (
        "SELECT DISTINCT m.store_id FROM memberships m WHERE NOT EXISTS "
        "(SELECT 1 FROM memberships o WHERE o.store_id = m.store_id AND o.role = 'owner' AND o.is_active)"
    ),
}


async def reconcile_memberships(conn) -> dict[str, Any]:
    """Corre las revisiones con una conexión o sesión async. `problems` = 0 si todo cuadra."""
    return await run_checks(conn, CHECKS, "SELECT COUNT(*) FROM memberships", "memberships")


async def run_daily_membership_reconciliation(session) -> int:
    """Trabajo del scheduler: deja una línea en el log y devuelve cuántos problemas hay."""
    return log_report("membership_reconciliation", await reconcile_memberships(session))
