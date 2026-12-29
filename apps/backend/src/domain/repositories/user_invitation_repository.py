from abc import ABC, abstractmethod
from uuid import UUID

from src.domain.entities.user_invitation import UserInvitation


class IUserInvitationRepository(ABC):
    @abstractmethod
    async def save(self, invitation: UserInvitation) -> UserInvitation: ...

    @abstractmethod
    async def set_branches(self, invitation_id: UUID, store_id: UUID, branch_ids: list[UUID]) -> None:
        """Sucursales de la invitación (Fase 3c); vacía = la Principal, como siempre."""

    @abstractmethod
    async def branches_by_invitation(self, invitation_ids: list[UUID]) -> dict[UUID, list[UUID]]: ...

    @abstractmethod
    async def get_by_id(self, invitation_id: UUID) -> UserInvitation | None: ...

    @abstractmethod
    async def get_by_store(self, store_id: UUID, invitation_id: UUID) -> UserInvitation | None: ...

    @abstractmethod
    async def get_by_token_hash(self, token_hash: str) -> UserInvitation | None: ...

    @abstractmethod
    async def get_pending_by_store_and_email(self, store_id: UUID, email: str) -> UserInvitation | None: ...

    @abstractmethod
    async def get_latest_pending_by_email(self, email: str) -> UserInvitation | None:
        """La invitación pendiente más reciente a ese correo, de cualquier tienda."""

    @abstractmethod
    async def list_by_store(self, store_id: UUID, limit: int = 50, offset: int = 0) -> tuple[list[UserInvitation], int]: ...
