"""Las tiendas de la persona y cambiar de tienda sin cerrar sesión (plan de sucursales
§6.1-6.2 y §11, Fase 2).

No pasan por el contexto del negocio (`get_current_user_context`): se pueden usar aunque
la tienda actual esté en consulta, archivada o bloqueada, o la persona ya no trabaje ahí,
justamente para irse a otra. Solo necesitan una sesión válida; la lista muestra solo las
tiendas donde trabaja hoy y cambiar solo va a una de esas.
"""

import logging
from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from src.application.exceptions import ConflictError, UnauthorizedError
from src.application.use_cases.auth.session_store import (
    list_store_options,
    reads_memberships,
    store_entry_error,
    switch_store,
)
from src.domain.entities.user import User
from src.infrastructure.database.repositories.membership_repository import MembershipRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.presentation.api.v1.session_payload import chosen_store_response
from src.presentation.dependencies import get_current_user, get_membership_repo, get_store_repo, get_user_repo

logger = logging.getLogger(__name__)

router = APIRouter(tags=["me"])


class StoreOptionDTO(BaseModel):
    store_id: UUID
    store_name: str
    role: str
    last_used_at: datetime | None = None
    # Por qué no se puede abrir ahora (p. ej. bloqueada); null = se puede.
    unavailable_reason: str | None = None


class StoreOptionListDTO(BaseModel):
    items: list[StoreOptionDTO]


class SwitchStoreDTO(BaseModel):
    store_id: UUID
    # Fase 3b: la sucursal a la que entra (sin ella, la de siempre en esa tienda).
    branch_id: UUID | None = None


class SessionUserDTO(BaseModel):
    """El `user` de la sesión para la tienda elegida (mismo formato que el login)."""

    user: dict


async def _account(raw_user: dict, user_repo: UserRepository) -> User:
    """La persona de la sesión. Con membresías, si puede entrar a cada tienda lo dice su
    membresía (session_store.py); en "legacy", `users.is_active` como siempre."""
    user = await user_repo.get_by_id(UUID(str(raw_user["id"])))
    if user is None:
        raise UnauthorizedError("Usuario local no encontrado")
    if not reads_memberships() and not user.is_active:
        raise UnauthorizedError("Usuario inactivo")
    return user


@router.get("/me/memberships", response_model=StoreOptionListDTO)
async def list_my_stores(
    raw_user: dict = Depends(get_current_user),
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    """Tiendas donde la persona trabaja hoy, la última elegida primero."""
    user = await _account(raw_user, user_repo)
    if not reads_memberships():
        store = await store_repo.get_by_id(user.store_id) if user.store_id else None
        items = (
            [
                StoreOptionDTO(
                    store_id=store.id,
                    store_name=store.name,
                    role=user.role,
                    unavailable_reason=store_entry_error(store),
                )
            ]
            if store
            else []
        )
        return StoreOptionListDTO(items=items)
    options = await list_store_options(
        membership_repo, store_repo, user_id=user.id, home_store_id=user.store_id
    )
    return StoreOptionListDTO(items=[StoreOptionDTO(**option.__dict__) for option in options])


@router.post("/session/context", response_model=SessionUserDTO)
async def switch_my_store(
    dto: SwitchStoreDTO,
    raw_user: dict = Depends(get_current_user),
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    """Cambiar de tienda: queda como la última elegida y devuelve la sesión nueva. Los
    tokens no cambian (dicen quién es la persona, no dónde trabaja)."""
    user = await _account(raw_user, user_repo)
    if not reads_memberships():
        raise ConflictError("Cambiar de tienda todavía no está disponible")
    chosen = await switch_store(membership_repo, store_repo, user_id=user.id, store_id=dto.store_id)
    logger.info(
        "session.store_switched",
        extra={"user_id": str(user.id), "store_id": str(chosen.membership.store_id)},
    )
    requested_branch = str(dto.branch_id) if dto.branch_id else None
    response = await chosen_store_response("", "", user, chosen, membership_repo, requested_branch)
    if requested_branch is not None and response.user.get("branch_id") != requested_branch:
        # Una sucursal elegida que no está disponible no se cambia por otra en silencio.
        raise ConflictError("Esa sucursal no está disponible para ti. Vuelve a cargar la página.")
    if requested_branch is not None:
        logger.info(
            "session.branch_switched",
            extra={"user_id": str(user.id), "store_id": str(chosen.membership.store_id), "branch_id": requested_branch},
        )
    return SessionUserDTO(user=response.user)
