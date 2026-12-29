from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.infrastructure.database.models.store_model import StoreModel


class PhotoProviderRepository:
    """`stores.photo_provider`: dónde van las fotos nuevas de la tienda (NULL = el valor por defecto)."""

    def __init__(self, session: AsyncSession):
        self._session = session

    async def get(self, store_id: UUID) -> str | None:
        result = await self._session.execute(select(StoreModel.photo_provider).where(StoreModel.id == store_id))
        return result.scalar_one_or_none()

    async def set(self, store_id: UUID, provider: str | None) -> bool:
        result = await self._session.execute(update(StoreModel).where(StoreModel.id == store_id).values(photo_provider=provider))
        await self._session.flush()
        return result.rowcount > 0
