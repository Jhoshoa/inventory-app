from abc import ABC, abstractmethod
from datetime import datetime
from typing import Any
from uuid import UUID


class ISyncRepository(ABC):
    @abstractmethod
    async def get_updates_since(
        self,
        store_id: UUID,
        since: datetime,
        *,
        include_cost: bool = True,
        branch_id: UUID | None = None,
        entities: frozenset[str] | None = None,
    ) -> list[Any]: ...

    @abstractmethod
    async def push_changes(
        self,
        store_id: UUID,
        device_id: str,
        changes: list[Any],
        user_id: UUID | None = None,
        user_role: str | None = None,
        *,
        cutoff: Any = None,
        branch_id: UUID | None = None,
    ) -> list[Any]: ...

    @abstractmethod
    async def apply_held_changes(self, store_id: UUID) -> int:
        """Aplica en orden las ventas en espera; devuelve cuantas resolvio."""
