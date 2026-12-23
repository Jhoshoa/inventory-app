from abc import ABC, abstractmethod
from datetime import datetime
from uuid import UUID

from src.domain.entities.membership import BranchRef, Membership


class IMembershipRepository(ABC):
    @abstractmethod
    async def list_for_user(self, user_id: UUID) -> list[Membership]:
        """Todas las membresías de la persona (activas o no), con sus sucursales."""

    @abstractmethod
    async def active_branches(self, store_id: UUID) -> list[BranchRef]:
        """Sucursales activas del negocio, la Principal primero."""

    @abstractmethod
    async def touch_last_used(self, membership_id: UUID, when: datetime) -> None:
        """La persona eligió este negocio (Fase 2): se entra a él la próxima vez."""

    @abstractmethod
    async def add(self, user_id: UUID, store_id: UUID, role: str, last_used_at: datetime | None = None) -> Membership:
        """Suma la persona a otro negocio (invitación a una cuenta que ya existe, Fase 2).
        Un Encargado o Cajero queda en la Principal; el Dueño ve todas (sin filas)."""
