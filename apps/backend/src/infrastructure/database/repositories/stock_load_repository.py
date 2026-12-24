"""Cargas por CSV aplicadas (migración 062)."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.repositories.stock_load_repository import IStockLoadRepository, StockLoadRecord
from src.infrastructure.database.models import StockLoadModel


def _record(model: StockLoadModel) -> StockLoadRecord:
    return StockLoadRecord(
        id=model.id,
        store_id=model.store_id,
        branch_id=model.branch_id,
        content_hash=model.content_hash,
        rows=model.rows,
        units=model.units,
        created_at=model.created_at,
    )


class StockLoadRepository(IStockLoadRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def get(self, load_id: UUID) -> StockLoadRecord | None:
        model = await self._session.get(StockLoadModel, load_id)
        return _record(model) if model is not None else None

    async def last_same(
        self, store_id: UUID, branch_id: UUID, content_hash: str, since: datetime
    ) -> StockLoadRecord | None:
        model = await self._session.scalar(
            select(StockLoadModel)
            .where(
                StockLoadModel.store_id == store_id,
                StockLoadModel.branch_id == branch_id,
                StockLoadModel.content_hash == content_hash,
                StockLoadModel.created_at >= since,
            )
            .order_by(StockLoadModel.created_at.desc())
            .limit(1)
        )
        return _record(model) if model is not None else None

    async def claim(self, record: StockLoadRecord, user_id: UUID | None) -> bool:
        dialect = self._session.sync_session.get_bind().dialect.name
        insert = pg_insert if dialect == "postgresql" else sqlite_insert
        claimed = await self._session.scalar(
            insert(StockLoadModel)
            .values(
                id=record.id,
                store_id=record.store_id,
                branch_id=record.branch_id,
                content_hash=record.content_hash,
                rows=record.rows,
                units=record.units,
                created_by_user_id=user_id,
                created_at=record.created_at,
            )
            .on_conflict_do_nothing(index_elements=["id"])
            .returning(StockLoadModel.id)
        )
        return claimed is not None
