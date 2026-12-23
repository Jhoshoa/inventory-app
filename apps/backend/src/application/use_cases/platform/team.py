"""Equipo de plataforma (docs/plataforma/PLAN.md §5, §6.8).

Solo admin (platform.team.manage). La persona ya debe tener cuenta en la app:
se le da un rol de plataforma, se le cambia o se le quita. Siempre queda al
menos un admin activo, y cada cambio va al registro con su motivo.
"""

from dataclasses import dataclass
from uuid import UUID

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.application.use_cases.platform.audit import PlatformAction, PlatformAuditor
from src.application.use_cases.platform.get_platform_actor import PlatformActor
from src.domain.entities.platform_access import PlatformRole, parse_platform_role
from src.domain.entities.user import User
from src.domain.repositories.user_repository import IUserRepository


@dataclass
class TeamChange:
    user: User
    before: str | None
    after: str | None


def _require_reason(reason: str) -> str:
    reason = (reason or "").strip()
    if len(reason) < 3:
        raise ApplicationError("Escribe el motivo")
    return reason


def _role(value: str) -> PlatformRole:
    role = parse_platform_role(value)
    if role is None:
        raise ApplicationError("Rol desconocido")
    return role


class PlatformTeam:
    def __init__(self, user_repo: IUserRepository, auditor: PlatformAuditor):
        self._users = user_repo
        self._auditor = auditor

    async def list(self) -> "list[User]":  # `list` es un método de esta clase
        staff = await self._users.list_platform_staff()
        order = {PlatformRole.ADMIN: 0, PlatformRole.BILLING: 1, PlatformRole.SUPPORT: 2}
        return sorted(staff, key=lambda u: (order.get(parse_platform_role(u.platform_role), 9), u.email))

    async def _admins(self) -> int:
        return sum(1 for u in await self._users.list_platform_staff() if u.platform_role == PlatformRole.ADMIN)

    async def _member(self, user_id: UUID) -> User:
        user = await self._users.get_by_id(user_id)
        if user is None or parse_platform_role(user.platform_role) is None:
            raise NotFoundError("Esa persona no está en el equipo")
        return user

    async def _keep_one_admin(self, user: User, new_role: str | None) -> None:
        if user.platform_role == PlatformRole.ADMIN and new_role != PlatformRole.ADMIN and await self._admins() <= 1:
            raise ConflictError("Tiene que quedar al menos un admin")

    async def _record(self, actor: PlatformActor, action: PlatformAction, change: TeamChange, reason: str) -> None:
        user = change.user
        await self._auditor.record(
            actor,
            action,
            before={"email": user.email, "platform_role": change.before},
            after={"email": user.email, "platform_role": change.after},
            reason=reason,
        )

    async def add(self, actor: PlatformActor, email: str, role: str, reason: str) -> TeamChange:
        reason = _require_reason(reason)
        new_role = _role(role)
        user = await self._users.get_by_email((email or "").strip().lower())
        if user is None:
            raise NotFoundError("No hay una cuenta con ese correo: la persona primero crea su cuenta en la app")
        if not user.is_active:
            raise ConflictError("Esa cuenta está desactivada")
        if parse_platform_role(user.platform_role) is not None:
            raise ConflictError("Esa persona ya está en el equipo: cambia su rol")
        await self._users.set_platform_role(user.id, new_role.value)
        change = TeamChange(user=user, before=None, after=new_role.value)
        await self._record(actor, PlatformAction.TEAM_MEMBER_ADDED, change, reason)
        return change

    async def change_role(self, actor: PlatformActor, user_id: UUID, role: str, reason: str) -> TeamChange:
        reason = _require_reason(reason)
        new_role = _role(role)
        user = await self._member(user_id)
        if user.platform_role == new_role:
            raise ConflictError("Ya tiene ese rol")
        await self._keep_one_admin(user, new_role.value)
        change = TeamChange(user=user, before=user.platform_role, after=new_role.value)
        await self._users.set_platform_role(user.id, new_role.value)
        await self._record(actor, PlatformAction.TEAM_ROLE_CHANGED, change, reason)
        return change

    async def remove(self, actor: PlatformActor, user_id: UUID, reason: str) -> TeamChange:
        reason = _require_reason(reason)
        user = await self._member(user_id)
        await self._keep_one_admin(user, None)
        change = TeamChange(user=user, before=user.platform_role, after=None)
        await self._users.set_platform_role(user.id, None)
        await self._record(actor, PlatformAction.TEAM_MEMBER_REMOVED, change, reason)
        return change
