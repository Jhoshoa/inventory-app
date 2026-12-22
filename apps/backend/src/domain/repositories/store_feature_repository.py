from abc import ABC, abstractmethod
from uuid import UUID

from src.domain.entities.features import StoreFeature


class IStoreFeatureRepository(ABC):
    @abstractmethod
    async def list_by_store(self, store_id: UUID) -> list[StoreFeature]: ...

    @abstractmethod
    async def list_all(self) -> list[StoreFeature]: ...

    @abstractmethod
    async def upsert(self, row: StoreFeature) -> StoreFeature:
        """Una fila por tienda y función: la nueva reemplaza a la anterior."""

    @abstractmethod
    async def delete(self, store_id: UUID, feature: str) -> bool: ...
