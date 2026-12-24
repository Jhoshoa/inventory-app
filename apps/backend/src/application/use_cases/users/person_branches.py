"""Personas por sucursal y rol Encargado (plan de sucursales §5 y §6.3, Fase 3c).

- El Dueño trabaja en todas las sucursales (sin filas). Encargados y cajeros, en una o
  varias (`membership_branches`): siempre al menos una activa del negocio.
- El rol Encargado existe solo con Multi-sucursal (o la función `branch_manager_role`,
  D-B7: va incluida en Multi-sucursal por ahora). La API lo rechaza sin la función, al
  invitar y al cambiar el rol; quitar la función a quien ya es Encargado es Fase 5.
- Una invitación guarda sus sucursales; al aceptarla la membresía queda en las que sigan
  activas (si ninguna sigue, la Principal, como siempre).
"""

from uuid import UUID

from src.application.exceptions import ApplicationError, ConflictError, ForbiddenError, NotFoundError
from src.domain.entities.membership import BranchRef
from src.domain.entities.user_invitation import UserInvitation
from src.domain.repositories.membership_repository import IMembershipRepository
from src.domain.repositories.user_invitation_repository import IUserInvitationRepository
from src.domain.repositories.user_repository import IUserRepository

MANAGER = "manager"
MANAGER_OFF = "El rol Encargado viene con Multi-sucursal. Escríbenos para activarlo."
OWNER_SEES_ALL = "El dueño trabaja en todas las sucursales."


def check_role_allowed(role: str, manager_allowed: bool) -> None:
    if role == MANAGER and not manager_allowed:
        raise ForbiddenError(MANAGER_OFF)


def chosen_branches(active: list[BranchRef], branch_ids: list[UUID] | None) -> list[UUID]:
    """Las sucursales pedidas, todas activas y de este negocio, sin repetir y en el orden
    del negocio (la Principal primero). Nunca una lista vacía."""
    wanted = set(branch_ids or [])
    if not wanted:
        raise ApplicationError("Elige al menos una sucursal", {"field": "branch_ids"})
    known = {branch.id for branch in active}
    if wanted - known:
        raise ApplicationError("Alguna sucursal ya no está activa. Vuelve a cargar la página.", {"field": "branch_ids"})
    return [branch.id for branch in active if branch.id in wanted]


class SetPersonBranchesUseCase:
    def __init__(self, user_repo: IUserRepository, membership_repo: IMembershipRepository):
        self._users = user_repo
        self._memberships = membership_repo

    async def execute(self, store_id: UUID, user_id: UUID, branch_ids: list[UUID]) -> list[UUID]:
        person = await self._users.get_by_store(store_id, user_id)
        if person is None:
            raise NotFoundError("Usuario no encontrado")
        if person.role == "owner":
            raise ConflictError(OWNER_SEES_ALL)
        branches = chosen_branches(await self._memberships.active_branches(store_id), branch_ids)
        await self._memberships.set_branches(store_id, user_id, branches)
        return branches


async def invitation_branches(
    membership_repo: IMembershipRepository, store_id: UUID, role: str, branch_ids: list[UUID] | None
) -> list[UUID]:
    """Las sucursales que se guardan con una invitación: ninguna para el Dueño (ve todas)
    ni si no se eligió (la Principal al aceptar, como siempre)."""
    if role == "owner" or not branch_ids:
        return []
    return chosen_branches(await membership_repo.active_branches(store_id), branch_ids)


async def apply_invitation_branches(
    invitation_repo: IUserInvitationRepository,
    membership_repo: IMembershipRepository,
    invitation: UserInvitation,
    user_id: UUID,
) -> None:
    """Al aceptar: la membresía queda en las sucursales de la invitación que sigan activas.
    Se llama en la misma transacción que crea la membresía."""
    if invitation.role == "owner":
        return
    saved = (await invitation_repo.branches_by_invitation([invitation.id])).get(invitation.id, [])
    if not saved:
        return
    active = {branch.id for branch in await membership_repo.active_branches(invitation.store_id)}
    still = [branch_id for branch_id in saved if branch_id in active]
    if still:
        await membership_repo.set_branches(invitation.store_id, user_id, still)
