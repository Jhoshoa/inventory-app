from abc import ABC, abstractmethod
from datetime import date
from uuid import UUID

from src.domain.entities.branch import Branch, BranchToday


class IBranchRepository(ABC):
    @abstractmethod
    async def list_by_store(self, store_id: UUID) -> list[Branch]: ...

    @abstractmethod
    async def get(self, store_id: UUID, branch_id: UUID) -> Branch | None: ...

    @abstractmethod
    async def lock_store(self, store_id: UUID) -> None:
        """Bloquea la fila del negocio hasta el fin de la transacción (dos altas a la vez
        no pasan el límite)."""

    @abstractmethod
    async def count_active(self, store_id: UUID) -> int: ...

    @abstractmethod
    async def name_taken(self, store_id: UUID, name: str, exclude_id: UUID | None = None) -> bool: ...

    @abstractmethod
    async def save(self, branch: Branch) -> Branch: ...

    @abstractmethod
    async def stock_units(self, branch_id: UUID) -> int: ...

    async def open_transfers(self, store_id: UUID, branch_id: UUID) -> int:
        """Fase 4a. No abstracto: sin transferencias, 0."""
        return 0

    @abstractmethod
    async def product_stock(self, store_id: UUID, product_id: UUID) -> list[tuple[Branch, int, int]] | None: ...

    @abstractmethod
    async def has_open_day(self, branch_id: UUID) -> bool: ...

    @abstractmethod
    async def people_only_here(self, store_id: UUID, branch_id: UUID) -> int:
        """Personas activas (no dueños) que solo trabajan en esta sucursal."""

    @abstractmethod
    async def today(self, store_id: UUID, business_date: date) -> dict[UUID, BranchToday]: ...
