import hashlib
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from src.application.exceptions import ConflictError
from src.application.ports.email_sender import IEmailSender
from src.application.use_cases.auth.session_store import reads_memberships
from src.config.settings import settings
from src.domain.entities.user_invitation import UserInvitation
from src.domain.repositories.membership_repository import IMembershipRepository
from src.domain.repositories.store_repository import IStoreRepository
from src.domain.repositories.user_invitation_repository import IUserInvitationRepository
from src.domain.repositories.user_repository import IUserRepository


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


@dataclass
class CreateUserInvitationInput:
    store_id: UUID
    invited_by_user_id: UUID
    invited_by_name: str
    email: str
    role: str


@dataclass
class CreateUserInvitationResult:
    invitation: UserInvitation
    raw_token: str


class CreateUserInvitationUseCase:
    def __init__(
        self,
        invitation_repo: IUserInvitationRepository,
        user_repo: IUserRepository,
        store_repo: IStoreRepository,
        email_sender: IEmailSender,
        membership_repo: IMembershipRepository | None = None,
    ):
        self._invitation_repo = invitation_repo
        self._user_repo = user_repo
        self._store_repo = store_repo
        self._email_sender = email_sender
        self._membership_repo = membership_repo

    async def execute(self, input: CreateUserInvitationInput) -> CreateUserInvitationResult:
        existing_account = await existing_account_check(
            self._user_repo, self._membership_repo, input.email, input.store_id
        )

        existing_invitation = await self._invitation_repo.get_pending_by_store_and_email(
            input.store_id, input.email
        )
        if existing_invitation is not None:
            raise ConflictError("Ya existe una invitación pendiente para este email")

        raw_token = secrets.token_urlsafe(32)
        now = datetime.now(UTC)
        invitation = UserInvitation(
            id=uuid4(),
            store_id=input.store_id,
            email=input.email,
            role=input.role,
            token_hash=hash_token(raw_token),
            status="pending",
            expires_at=now + timedelta(days=settings.INVITATION_EXPIRE_DAYS),
            invited_by_user_id=input.invited_by_user_id,
            last_sent_at=now,
            send_count=1,
        )
        saved = await self._invitation_repo.save(invitation)

        store = await self._store_repo.get_by_id(input.store_id)
        invite_url = f"{settings.FRONTEND_URL}/invite/{raw_token}"
        await self._email_sender.send_invitation(
            to_email=input.email,
            store_name=store.name if store else "tu tienda",
            invite_url=invite_url,
            invited_by=input.invited_by_name,
            role=input.role,
            expires_in_days=settings.INVITATION_EXPIRE_DAYS,
            # Solo cuando hace falta: otros remitentes (y los de las pruebas) no lo conocen.
            **({"existing_account": True} if existing_account else {}),
        )
        return CreateUserInvitationResult(invitation=saved, raw_token=raw_token)


ALREADY_MEMBER_MESSAGE = "Esta persona ya es parte de tu tienda"
FORMER_MEMBER_MESSAGE = "Esta persona ya estuvo en tu tienda. Vuelve a darle acceso desde la lista de personas."
EXISTING_USER_MESSAGE = "Este email ya pertenece a un usuario existente"


async def existing_account_check(
    user_repo: IUserRepository,
    membership_repo: IMembershipRepository | None,
    email: str,
    store_id: UUID,
) -> bool:
    """¿El correo ya tiene cuenta? (Fase 2) Se la puede invitar a esta tienda si todavía no
    está en ella: aceptará entrando con su cuenta. Sin membresías ("legacy") se niega como
    siempre: ahí una persona solo puede estar en un negocio."""
    existing_user = await user_repo.get_by_email(email)
    if existing_user is None:
        return False
    if membership_repo is None or not reads_memberships():
        raise ConflictError(EXISTING_USER_MESSAGE)
    here = next((m for m in await membership_repo.list_for_user(existing_user.id) if m.store_id == store_id), None)
    if here is not None:
        raise ConflictError(ALREADY_MEMBER_MESSAGE if here.is_active else FORMER_MEMBER_MESSAGE)
    return True
