from abc import ABC, abstractmethod
from datetime import datetime
from uuid import UUID

from src.domain.entities.stock_transfer import StockTransfer, TransferItem, TransferItemBatch, TransferSummary


class IStockTransferRepository(ABC):
    @abstractmethod
    async def next_number(self, store_id: UUID) -> int:
        """El siguiente correlativo, con la fila del negocio bloqueada hasta el commit."""

    @abstractmethod
    async def get(self, store_id: UUID, transfer_id: UUID, *, for_update: bool = False) -> StockTransfer | None: ...

    @abstractmethod
    async def get_by_client_key(self, store_id: UUID, client_key: str) -> StockTransfer | None: ...

    @abstractmethod
    async def add(self, transfer: StockTransfer, client_key: str | None) -> None: ...

    @abstractmethod
    async def replace_items(self, store_id: UUID, transfer_id: UUID, items: list[TransferItem], note: str | None) -> None: ...

    @abstractmethod
    async def mark(self, store_id: UUID, transfer_id: UUID, status: str, user_id: UUID | None, at: datetime) -> None:
        """Pasa a `sent`, `received` o `cancelled` con quién y cuándo."""

    @abstractmethod
    async def save_sent_batches(self, store_id: UUID, transfer_id: UUID, product_id: UUID, batches: list[TransferItemBatch]) -> None: ...

    @abstractmethod
    async def save_received(
        self, store_id: UUID, transfer_id: UUID, product_id: UUID, quantity_received: int, reason: str | None
    ) -> None: ...

    @abstractmethod
    async def list_page(
        self,
        store_id: UUID,
        branch_id: UUID,
        *,
        box: str,
        status: str | None,
        limit: int,
        offset: int,
    ) -> tuple[list[StockTransfer], int]: ...

    @abstractmethod
    async def summary(self, store_id: UUID, branch_id: UUID) -> TransferSummary: ...

    @abstractmethod
    async def open_for_branch(self, store_id: UUID, branch_id: UUID) -> int:
        """Borradores que salen de la sucursal y enviadas que salen o llegan a ella."""

    @abstractmethod
    async def product_in_transit(self, store_id: UUID, product_id: UUID) -> bool: ...
