"""Complementos con precio (Fase 5d): precios del catálogo y qué cobra cada tienda."""

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.features import CATALOG_BY_KEY
from src.domain.entities.plan import Addon
from src.infrastructure.database.models.feature_price_model import FeaturePriceModel
from src.infrastructure.database.models.store_feature_model import StoreFeatureModel


class AddonRepository:
    def __init__(self, session: AsyncSession):
        self._session = session

    async def prices(self) -> dict[str, Decimal]:
        rows = (await self._session.execute(select(FeaturePriceModel))).scalars().all()
        return {r.feature_key: r.monthly_price for r in rows}

    async def set_price(self, key: str, price: Decimal | None, by_email: str) -> None:
        if price is None:
            await self._session.execute(delete(FeaturePriceModel).where(FeaturePriceModel.feature_key == key))
        else:
            model = await self._session.get(FeaturePriceModel, key)
            if model is None:
                model = FeaturePriceModel(feature_key=key)
                self._session.add(model)
            model.monthly_price = price
            model.updated_at = datetime.now(UTC)
            model.updated_by_email = by_email
        await self._session.flush()

    async def charged_by_store(self, store_ids: list[UUID], now: datetime | None = None) -> dict[UUID, tuple[Addon, ...]]:
        """Los complementos cobrados de varias tiendas, en una consulta."""
        if not store_ids:
            return {}
        now = now or datetime.now(UTC)
        rows = (
            await self._session.execute(
                select(
                    StoreFeatureModel.store_id,
                    StoreFeatureModel.feature,
                    StoreFeatureModel.expires_at,
                    FeaturePriceModel.monthly_price,
                )
                .join(FeaturePriceModel, FeaturePriceModel.feature_key == StoreFeatureModel.feature)
                .where(
                    StoreFeatureModel.store_id.in_(store_ids),
                    StoreFeatureModel.charged.is_(True),
                    StoreFeatureModel.enabled.is_(True),
                )
            )
        ).all()
        out: dict[UUID, list[Addon]] = {}
        for store_id, key, expires_at, price in rows:
            # La fecha se mira aquí (SQLite guarda sin zona): una fila vencida no se cobra.
            if expires_at is not None and (expires_at if expires_at.tzinfo else expires_at.replace(tzinfo=UTC)) <= now:
                continue
            feature = CATALOG_BY_KEY.get(key)
            if feature is not None:
                out.setdefault(store_id, []).append(Addon(key, feature.name, price))
        return {k: tuple(v) for k, v in out.items()}

    async def charged(self, store_id: UUID, now: datetime | None = None) -> tuple[Addon, ...]:
        return (await self.charged_by_store([store_id], now)).get(store_id, ())
