"""Quien opera en Plataforma.

A proposito NO mira la tienda propia de la persona: un admin con su tienda
vencida, archivada o sin tienda entra igual (PLAN.md §4 y §9.3). Por eso no usa
GetCurrentUserContextUseCase ni la regla del modo consulta.
"""

from dataclasses import dataclass, field
from uuid import UUID

from src.application.exceptions import ForbiddenError, UnauthorizedError
from src.domain.entities.platform_access import PlatformPermission, parse_platform_role, permissions_for
from src.domain.repositories.user_repository import IUserRepository


@dataclass
class PlatformActor:
    id: UUID
    email: str
    full_name: str | None
    role: str
    permissions: frozenset[PlatformPermission] = field(default_factory=frozenset)
    ip: str | None = None
    user_agent: str | None = None

    def can(self, permission: PlatformPermission) -> bool:
        return permission in self.permissions


class GetPlatformActorUseCase:
    def __init__(self, user_repo: IUserRepository):
        self._user_repo = user_repo

    async def execute(self, user_id: UUID, *, ip: str | None = None, user_agent: str | None = None) -> PlatformActor:
        user = await self._user_repo.get_by_id(user_id)
        if user is None:
            raise UnauthorizedError("Usuario local no encontrado")
        if not user.is_active:
            raise UnauthorizedError("Usuario inactivo")
        role = parse_platform_role(user.platform_role)
        if role is None:
            raise ForbiddenError("Permiso requerido: personal de la plataforma")
        return PlatformActor(
            id=user.id,
            email=user.email,
            full_name=user.full_name,
            role=role.value,
            permissions=permissions_for(role),
            ip=ip,
            user_agent=(user_agent or "")[:300] or None,
        )
