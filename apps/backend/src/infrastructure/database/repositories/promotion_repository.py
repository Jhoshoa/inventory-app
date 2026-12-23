from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.promotion import Promotion
from src.domain.repositories.promotion_repository import IPromotionRepository
from src.infrastructure.database.models.promotion_model import PromotionModel, PromotionStoreModel


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


class PromotionRepository(IPromotionRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def add(self, promotion: Promotion) -> Promotion:
        model = PromotionModel(
            id=promotion.id,
            name=promotion.name,
            plan_code=promotion.plan_code,
            monthly_price=promotion.monthly_price,
            starts_at=promotion.starts_at,
            ends_at=promotion.ends_at,
            reason=promotion.reason,
            created_by_email=promotion.created_by_email,
            created_at=promotion.created_at,
            stores=[PromotionStoreModel(store_id=store_id) for store_id in sorted(promotion.store_ids)],
        )
        self._session.add(model)
        await self._session.flush()
        return promotion

    async def get(self, promotion_id: UUID) -> Promotion | None:
        model = await self._session.get(PromotionModel, promotion_id)
        return self._to_entity(model) if model else None

    async def relevant(self, at: datetime) -> list[Promotion]:
        result = await self._session.execute(
            select(PromotionModel).where(
                PromotionModel.ends_at >= at,
                or_(PromotionModel.ended_at.is_(None), PromotionModel.ended_at > at),
            )
        )
        return [self._to_entity(m) for m in result.scalars()]

    async def list_recent(self, limit: int = 100) -> list[Promotion]:
        result = await self._session.execute(
            select(PromotionModel).order_by(PromotionModel.created_at.desc()).limit(limit)
        )
        return [self._to_entity(m) for m in result.scalars()]

    async def end(self, promotion_id: UUID, at: datetime, by_email: str, reason: str) -> Promotion | None:
        model = await self._session.get(PromotionModel, promotion_id)
        if model is None:
            return None
        model.ended_at = at
        model.ended_by_email = by_email
        model.end_reason = reason
        await self._session.flush()
        return self._to_entity(model)

    @staticmethod
    def _to_entity(model: PromotionModel) -> Promotion:
        return Promotion(
            id=model.id,
            name=model.name,
            plan_code=model.plan_code,
            monthly_price=Decimal(model.monthly_price),
            starts_at=_aware(model.starts_at),
            ends_at=_aware(model.ends_at),
            reason=model.reason,
            created_by_email=model.created_by_email,
            created_at=_aware(model.created_at),
            store_ids=frozenset(s.store_id for s in model.stores),
            ended_at=_aware(model.ended_at),
            ended_by_email=model.ended_by_email,
            end_reason=model.end_reason,
        )
