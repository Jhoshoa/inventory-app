from abc import ABC, abstractmethod
from datetime import datetime
from uuid import UUID

from src.domain.entities.promotion import Promotion


class IPromotionRepository(ABC):
    @abstractmethod
    async def add(self, promotion: Promotion) -> Promotion: ...

    @abstractmethod
    async def get(self, promotion_id: UUID) -> Promotion | None: ...

    @abstractmethod
    async def relevant(self, at: datetime) -> list[Promotion]:
        """Las que no terminaron antes de `at`: vigentes y programadas (para el monto mes por mes)."""

    @abstractmethod
    async def list_recent(self, limit: int = 100) -> list[Promotion]:
        """Todas, las más nuevas primero."""

    @abstractmethod
    async def end(self, promotion_id: UUID, at: datetime, by_email: str, reason: str) -> Promotion | None: ...
