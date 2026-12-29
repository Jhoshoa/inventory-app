"""Aceptar una invitación con la cuenta que la persona ya tiene (plan de sucursales §6.3,
Fase 2): se suma a la tienda con el rol invitado, sin crear otra cuenta ni tocar las
tiendas donde ya trabaja.

Solo la persona dueña del correo invitado, con su sesión iniciada. La tienda nueva queda
como la última elegida: entra a ella al aceptar.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from src.application.exceptions import ConflictError, ForbiddenError, UnauthorizedError
from src.application.use_cases.user_invitations.accept_user_invitation import pending_invitation
from src.domain.entities.membership import Membership
from src.domain.entities.user_invitation import UserInvitation
from src.domain.repositories.membership_repository import IMembershipRepository
from src.domain.repositories.user_invitation_repository import IUserInvitationRepository
from src.domain.repositories.user_repository import IUserRepository

OTHER_ACCOUNT_MESSAGE = "Esta invitación es para otro correo. Entra con la cuenta a la que llegó la invitación."
ALREADY_HERE_MESSAGE = "Ya eres parte de esta tienda"
LEFT_HERE_MESSAGE = "Ya estuviste en esta tienda. Pídele al dueño que te vuelva a dar acceso."


@dataclass
class AcceptInvitationAsMemberInput:
    token: str
    user_id: UUID


class AcceptInvitationAsMemberUseCase:
    def __init__(
        self,
        invitation_repo: IUserInvitationRepository,
        user_repo: IUserRepository,
        membership_repo: IMembershipRepository,
    ):
        self._invitation_repo = invitation_repo
        self._user_repo = user_repo
        self._membership_repo = membership_repo

    async def execute(self, input: AcceptInvitationAsMemberInput) -> Membership:
        invitation = await pending_invitation(self._invitation_repo, input.token, datetime.now(UTC))
        return await self.accept(invitation, input.user_id)

    async def accept(self, invitation: UserInvitation, user_id: UUID) -> Membership:
        """La invitación ya revisada (pendiente y vigente): p. ej. la que encontró Google."""
        now = datetime.now(UTC)
        user = await self._user_repo.get_by_id(user_id)
        if user is None:
            raise UnauthorizedError("Usuario local no encontrado")
        # Sin revisar `users.is_active`: alguien dado de baja en su tienda de siempre puede
        # sumarse a otra (es la copia del estado de esa tienda, no una cuenta suspendida).
        if (user.email or "").strip().lower() != invitation.email.strip().lower():
            raise ForbiddenError(OTHER_ACCOUNT_MESSAGE)

        here = next(
            (m for m in await self._membership_repo.list_for_user(user.id) if m.store_id == invitation.store_id),
            None,
        )
        if here is not None:
            raise ConflictError(ALREADY_HERE_MESSAGE if here.is_active else LEFT_HERE_MESSAGE)

        membership = await self._membership_repo.add(user.id, invitation.store_id, invitation.role, last_used_at=now)

        invitation.status = "accepted"
        invitation.accepted_by_user_id = user.id
        invitation.accepted_at = now
        await self._invitation_repo.save(invitation)
        return membership
