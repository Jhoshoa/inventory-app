from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.features import StoreFeature
from src.domain.repositories.store_feature_repository import IStoreFeatureRepository
from src.infrastructure.database.models.store_feature_model import StoreFeatureModel


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


class StoreFeatureRepository(IStoreFeatureRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def list_by_store(self, store_id: UUID) -> list[StoreFeature]:
        result = await self._session.execute(select(StoreFeatureModel).where(StoreFeatureModel.store_id == store_id))
        return [self._to_entity(m) for m in result.scalars()]

    async def list_all(self) -> list[StoreFeature]:
        result = await self._session.execute(select(StoreFeatureModel))
        return [self._to_entity(m) for m in result.scalars()]

    async def upsert(self, row: StoreFeature) -> StoreFeature:
        result = await self._session.execute(
            select(StoreFeatureModel).where(
                StoreFeatureModel.store_id == row.store_id, StoreFeatureModel.feature == row.feature
            )
        )
        model = result.scalar_one_or_none()
        if model is None:
            model = StoreFeatureModel(id=row.id, store_id=row.store_id, feature=row.feature)
            self._session.add(model)
        model.enabled = row.enabled
        model.limit_value = row.limit_value
        model.source = row.source
        model.granted_by = row.granted_by
        model.granted_by_email = row.granted_by_email
        model.granted_at = row.granted_at
        model.expires_at = row.expires_at
        model.note = row.note
        model.charged = bool(row.charged)
        await self._session.flush()
        return self._to_entity(model)

    async def delete(self, store_id: UUID, feature: str) -> bool:
        result = await self._session.execute(
            delete(StoreFeatureModel).where(StoreFeatureModel.store_id == store_id, StoreFeatureModel.feature == feature)
        )
        await self._session.flush()
        return (result.rowcount or 0) > 0

    @staticmethod
    def _to_entity(model: StoreFeatureModel) -> StoreFeature:
        return StoreFeature(
            id=model.id,
            store_id=model.store_id,
            feature=model.feature,
            enabled=bool(model.enabled),
            limit_value=model.limit_value,
            source=model.source,
            granted_by=model.granted_by,
            granted_by_email=model.granted_by_email,
            granted_at=_aware(model.granted_at),
            expires_at=_aware(model.expires_at),
            note=model.note,
            charged=bool(getattr(model, "charged", False)),
        )
