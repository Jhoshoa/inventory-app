"""Conciliación de las membresías (plan de sucursales §8.1, paso 3; Fase 1c).

Compara lo viejo (`users.store_id`, `role`, `is_active`) con `memberships`. Mientras dure
la escritura doble todo debe dar 0. Desde la Fase 2 una persona puede estar en varios
negocios: eso ya no es un problema, y lo viejo solo se compara para quien está en uno. Si algo no cuadra **solo avisa** (log): no corrige.

Desde la Fase 6b la app escribe solo `memberships` y el trigger de la 068 copia de vuelta a
`users` (para quien está en un negocio): sigue debiendo dar 0. `home_store_differs` revisa
que el negocio de siempre que ahora se calcula (la membresía más antigua) sea el mismo que
`users.store_id`. En la 6c, cuando se borren esas columnas, las revisiones que comparan con
`users` se quitan.
Lo usan el trabajo diario (`scheduler.py`), el ensayo con el backup y
`python -m scripts.reconcile_memberships`.
"""

from typing import Any

from src.infrastructure.database.reconciliation import log_report, run_checks

_ROLE = "CASE WHEN u.role IN ('owner', 'manager', 'cashier') THEN u.role ELSE 'cashier' END"

# nombre → SQL que devuelve los ids (de personas o negocios) con el problema.
CHECKS: dict[str, str] = {
    # Persona con negocio sin su membresía: en "membership" no podría entrar.
    "missing_membership": (
        "SELECT u.id FROM users u WHERE u.store_id IS NOT NULL AND NOT EXISTS "
        "(SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.store_id = u.store_id)"
    ),
    # Rol o estado distinto entre users y su membresía. Solo quien está en un único
    # negocio: con varios (Fase 2) `users.role`/`is_active` dejan de seguir a la membresía.
    "different_from_user": (
        "SELECT u.id FROM users u JOIN memberships m ON m.user_id = u.id AND m.store_id = u.store_id "
        f"WHERE (m.role <> {_ROLE} OR m.is_active <> COALESCE(u.is_active, true)) "
        "AND (SELECT COUNT(*) FROM memberships o WHERE o.user_id = u.id) = 1"
    ),
    # Fase 6b: el negocio de siempre sale de la membresía más antigua; tiene que ser el
    # mismo que `users.store_id` (si no, alguien entraría a otro negocio por defecto).
    "home_store_differs": (
        "SELECT u.id FROM users u WHERE u.store_id IS NOT NULL AND u.store_id <> "
        "(SELECT m.store_id FROM memberships m WHERE m.user_id = u.id ORDER BY m.created_at, m.store_id LIMIT 1)"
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
