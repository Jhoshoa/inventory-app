from abc import ABC, abstractmethod
from uuid import UUID

from src.domain.entities.membership import BranchRef, Membership


class IMembershipRepository(ABC):
    @abstractmethod
    async def list_for_user(self, user_id: UUID) -> list[Membership]:
        """Todas las membresías de la persona (activas o no), con sus sucursales."""

    @abstractmethod
    async def active_branches(self, store_id: UUID) -> list[BranchRef]:
        """Sucursales activas del negocio, la Principal primero."""
