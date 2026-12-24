"""La sucursal con la que entra la persona (plan de sucursales §7, Fase 1d).

Va en la respuesta de login y de renovación de la sesión (`user.branch_id`) para que la
web nombre su base sin conexión por negocio y sucursal **sin preguntar a la API**: sin
internet la página ya trae la sesión. Es la misma que usa la API cuando una petición no
manda `X-Branch-Id` (`resolve_branch`): la Principal, o la primera donde trabaja la
persona. Con 1 sucursal, siempre la Principal.

Nunca corta el login: si no se puede saber, no se manda y la web sigue con la base por
negocio (como antes de la 1d).
"""

import logging
from dataclasses import dataclass
from uuid import UUID

from src.application.exceptions import ApplicationError, BranchContextMismatchError
from src.application.use_cases.auth.store_context import resolve_branch

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class SessionBranch:
    id: UUID
    name: str
    # Sucursales activas donde puede trabajar la persona: con 2 o más, la web muestra
    # dónde está y cómo cambiar (Fase 3b).
    count: int
    # Fuera de la Principal la web también dice el nombre (Fase 3c: alguien solo en Centro).
    is_primary: bool = True


async def session_branch(
    membership_repo, user_id: UUID, store_id: UUID, role: str, requested: str | None = None
) -> SessionBranch | None:
    """La sucursal de la sesión: la pedida (la que ya tenía ese equipo, o la que eligió
    la persona) si todavía puede trabajar ahí; si no, la de siempre (`resolve_branch`).
    Renovar nunca cambia de sucursal mientras se pueda seguir ahí."""
    try:
        memberships = await membership_repo.list_for_user(user_id)
        membership = next((m for m in memberships if m.store_id == store_id), None)
        branch_ids = membership.branch_ids if membership is not None else None
        active = await membership_repo.active_branches(store_id)
        try:
            branch_id, allowed = resolve_branch(role, branch_ids, active, requested)
        except BranchContextMismatchError:
            branch_id, allowed = resolve_branch(role, branch_ids, active, None)
        if branch_id is None:
            return None
        names = {branch.id: branch.name for branch in active}
        primary = next((branch.id for branch in active if branch.is_primary), None)
        count = len(active) if allowed is None else len([b for b in active if b.id in allowed])
        return SessionBranch(branch_id, names.get(branch_id, ""), count, branch_id == primary)
    except ApplicationError:
        # Cajero sin sucursal asignada: entra igual (como hoy) y la web usa la base por negocio.
        return None
    except Exception:  # noqa: BLE001 - nunca dejar a alguien sin entrar por esto
        logger.exception("auth.default_branch_failed user=%s store=%s", user_id, store_id)
        return None


async def default_branch_id(membership_repo, user_id: UUID, store_id: UUID, role: str) -> UUID | None:
    branch = await session_branch(membership_repo, user_id, store_id, role)
    return branch.id if branch is not None else None
