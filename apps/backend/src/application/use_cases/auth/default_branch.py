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
from uuid import UUID

from src.application.exceptions import ApplicationError
from src.application.use_cases.auth.store_context import resolve_branch

logger = logging.getLogger(__name__)


async def default_branch_id(membership_repo, user_id: UUID, store_id: UUID, role: str) -> UUID | None:
    try:
        memberships = await membership_repo.list_for_user(user_id)
        membership = next((m for m in memberships if m.store_id == store_id), None)
        branch_id, _ = resolve_branch(
            role,
            membership.branch_ids if membership is not None else None,
            await membership_repo.active_branches(store_id),
            None,
        )
        return branch_id
    except ApplicationError:
        # Cajero sin sucursal asignada: entra igual (como hoy) y la web usa la base por negocio.
        return None
    except Exception:  # noqa: BLE001 - nunca dejar a alguien sin entrar por esto
        logger.exception("auth.default_branch_failed user=%s store=%s", user_id, store_id)
        return None
