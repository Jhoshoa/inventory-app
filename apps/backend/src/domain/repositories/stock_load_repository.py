from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True)
class StockLoadRecord:
    """Una carga por CSV ya aplicada (migración 062)."""

    id: UUID
    store_id: UUID
    branch_id: UUID
    content_hash: str
    rows: int
    units: int
    created_at: datetime


class IStockLoadRepository(ABC):
    @abstractmethod
    async def get(self, load_id: UUID) -> StockLoadRecord | None: ...

    @abstractmethod
    async def last_same(
        self, store_id: UUID, branch_id: UUID, content_hash: str, since: datetime
    ) -> StockLoadRecord | None:
        """La carga más reciente del mismo contenido en la sucursal desde `since`."""

    @abstractmethod
    async def claim(self, record: StockLoadRecord, user_id: UUID | None) -> bool:
        """Guarda la carga con su clave. False si la clave ya estaba (otra petición la
        aplicó; si va a la par, espera a que termine). En la misma transacción que el stock."""
