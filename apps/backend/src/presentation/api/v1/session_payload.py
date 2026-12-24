"""El `user` de la sesión que guarda la web (cookie `inventory_session`): lo devuelven el
login, la renovación, Google, aceptar una invitación y cambiar de tienda (Fase 2).

Desde la Fase 2 el negocio, el rol y la sucursal salen de la membresía elegida
(`session_store.py`) cuando `MEMBERSHIP_READ_SOURCE=membership`; en "legacy", de `users`
como siempre.
"""

from datetime import datetime
from uuid import UUID

from src.application.dto.auth_dto import AuthResponseDTO
from src.application.exceptions import UnauthorizedError
from src.application.use_cases.auth.default_branch import session_branch
from src.application.use_cases.auth.session_store import (
    SessionStore,
    choose_session_store,
    reads_memberships,
    store_entry_error,
)
from src.domain.entities.store import Store
from src.domain.entities.user import User
from src.domain.repositories.membership_repository import IMembershipRepository
from src.domain.repositories.store_repository import IStoreRepository


def _auth_response(
    access_token: str,
    refresh_token: str,
    *,
    user_id,
    email,
    store_id,
    full_name,
    role: str,
    store_name: str | None = None,
    trial_expires_at: datetime | None = None,
    days_until_trial_ends: int | None = None,
    subscription_status: str = "trial",
    access_status: str = "active",
    access_level: str = "full",
) -> AuthResponseDTO:
    return AuthResponseDTO(
        access_token=access_token,
        refresh_token=refresh_token,
        user={
            "id": str(user_id),
            "email": email,
            "store_id": str(store_id),
            "store_name": store_name,
            "full_name": full_name,
            "role": role,
            "trial_expires_at": trial_expires_at.isoformat() if trial_expires_at else None,
            "days_until_trial_ends": days_until_trial_ends,
            "subscription_status": subscription_status,
            "access_status": access_status,
            "access_level": access_level,
        },
    )


def _ensure_store_access(store: Store | None) -> None:
    """Corta el login/refresh si la tienda no puede entrar (store_access.py).

    Con el modo consulta activado, una tienda en consulta o archivada si entra
    (para consultar y pagar); solo una tienda bloqueada no entra.
    """
    error = store_entry_error(store)
    if error is not None:
        raise UnauthorizedError(error)


async def _with_branch(
    response: AuthResponseDTO, membership_repo: IMembershipRepository, requested_branch_id: str | None = None
) -> AuthResponseDTO:
    """Suma la sucursal de la sesión (Fase 1d: la web nombra con ella su base sin
    conexión; Fase 3b: su nombre y cuántas tiene la persona, y renovar la mantiene). Si no
    se sabe, no se manda (la web sigue con la base por negocio)."""
    user = response.user
    try:
        user_id, store_id = UUID(str(user["id"])), UUID(str(user["store_id"]))
    except (KeyError, TypeError, ValueError):
        return response
    branch = await session_branch(
        membership_repo, user_id, store_id, str(user.get("role") or "cashier"), requested_branch_id
    )
    if branch is not None:
        user["branch_id"] = str(branch.id)
        user["branch_name"] = branch.name
        user["branches_count"] = branch.count
        user["branch_is_primary"] = branch.is_primary
    return response


async def _store_response(
    access_token: str,
    refresh_token: str,
    local_user: User,
    store_id: UUID,
    store: Store | None,
    role: str,
    membership_repo: IMembershipRepository,
    stores_count: int | None = None,
    requested_branch_id: str | None = None,
) -> AuthResponseDTO:
    response = _auth_response(
        access_token,
        refresh_token,
        user_id=local_user.id,
        email=local_user.email,
        store_id=store_id,
        store_name=store.name if store else None,
        full_name=local_user.full_name,
        role=role,
        trial_expires_at=store.trial_expires_at if store else None,
        days_until_trial_ends=store.days_until_trial_ends if store else None,
        subscription_status=store.subscription_status if store else "trial",
        access_status=store.access_status if store else "active",
        access_level=store.access().level.value if store else "full",
    )
    if stores_count is not None:
        # Con 2 o más la web muestra dónde está la persona y cómo cambiar (Fase 2).
        response.user["stores_count"] = stores_count
    return await _with_branch(response, membership_repo, requested_branch_id)


async def chosen_store_response(
    access_token: str,
    refresh_token: str,
    local_user: User,
    chosen: SessionStore,
    membership_repo: IMembershipRepository,
    requested_branch_id: str | None = None,
) -> AuthResponseDTO:
    return await _store_response(
        access_token,
        refresh_token,
        local_user,
        chosen.membership.store_id,
        chosen.store,
        chosen.membership.role,
        membership_repo,
        chosen.stores_count,
        requested_branch_id,
    )


async def session_auth_response(
    access_token: str,
    refresh_token: str,
    local_user: User,
    store_repo: IStoreRepository,
    membership_repo: IMembershipRepository,
    *,
    requested_store_id: str | None = None,
    requested_branch_id: str | None = None,
    check_active_first: bool = False,
) -> AuthResponseDTO:
    """Respuesta de login, renovación y Google con la tienda de la sesión.

    `check_active_first`: la renovación revisaba la cuenta antes que la tienda y el login
    al revés; se mantiene cada orden para que los errores sean los mismos de siempre.
    Con membresías el estado es el de cada tienda (`users.is_active` es la copia de la de
    siempre: alguien dado de baja ahí puede seguir en otra)."""
    if reads_memberships():
        chosen = await choose_session_store(
            membership_repo,
            store_repo,
            user_id=local_user.id,
            home_store_id=local_user.store_id,
            requested_store_id=requested_store_id,
        )
        # Sin ninguna tienda activa, choose_session_store ya dijo "Usuario inactivo".
        return await chosen_store_response(
            access_token, refresh_token, local_user, chosen, membership_repo, requested_branch_id
        )

    if check_active_first and not local_user.is_active:
        raise UnauthorizedError("Usuario inactivo")
    store = await store_repo.get_by_id(local_user.store_id)
    _ensure_store_access(store)
    if not local_user.is_active:
        raise UnauthorizedError("Usuario inactivo")
    return await _store_response(
        access_token,
        refresh_token,
        local_user,
        local_user.store_id,
        store,
        local_user.role,
        membership_repo,
        requested_branch_id=requested_branch_id,
    )
