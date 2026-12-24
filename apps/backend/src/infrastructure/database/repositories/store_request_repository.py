from dataclasses import fields
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.store_request import STATUS_OPEN, StoreRequest
from src.infrastructure.database.models.store_request_model import StoreRequestModel

_FIELDS = [f.name for f in fields(StoreRequest)]


def _aware(value):
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


def _entity(model: StoreRequestModel) -> StoreRequest:
    data = {name: getattr(model, name) for name in _FIELDS}
    data["created_at"] = _aware(model.created_at)
    data["decided_at"] = _aware(model.decided_at)
    return StoreRequest(**data)


class StoreRequestRepository:
    def __init__(self, session: AsyncSession):
        self._session = session

    async def add_if_new(self, request: StoreRequest) -> bool:
        try:
            async with self._session.begin_nested():
                self._session.add(StoreRequestModel(**{name: getattr(request, name) for name in _FIELDS}))
                await self._session.flush()
        except IntegrityError:
            return False
        return True

    async def get(self, request_id: UUID) -> StoreRequest | None:
        model = await self._session.get(StoreRequestModel, request_id)
        return _entity(model) if model else None

    async def get_for_update(self, request_id: UUID) -> StoreRequest | None:
        model = (
            await self._session.execute(select(StoreRequestModel).where(StoreRequestModel.id == request_id).with_for_update())
        ).scalar_one_or_none()
        return _entity(model) if model else None

    async def by_key(self, key: str) -> StoreRequest | None:
        model = (await self._session.execute(select(StoreRequestModel).where(StoreRequestModel.idempotency_key == key))).scalar_one_or_none()
        return _entity(model) if model else None

    async def open_count(self, user_id: UUID) -> int:
        return int(
            (
                await self._session.execute(
                    select(func.count()).select_from(StoreRequestModel).where(
                        StoreRequestModel.user_id == user_id, StoreRequestModel.status == STATUS_OPEN
                    )
                )
            ).scalar_one()
        )

    async def open_count_all(self) -> int:
        return int(
            (
                await self._session.execute(
                    select(func.count()).select_from(StoreRequestModel).where(StoreRequestModel.status == STATUS_OPEN)
                )
            ).scalar_one()
        )

    async def list_for_user(self, user_id: UUID, limit: int = 20) -> list[StoreRequest]:
        rows = (
            await self._session.execute(
                select(StoreRequestModel)
                .where(StoreRequestModel.user_id == user_id, StoreRequestModel.store_id.is_not(None))
                .order_by(StoreRequestModel.created_at.desc())
                .limit(limit)
            )
        ).scalars().all()
        return [_entity(m) for m in rows]

    async def list_by_status(self, status: str | None, limit: int = 200) -> list[StoreRequest]:
        query = select(StoreRequestModel).order_by(StoreRequestModel.created_at.desc()).limit(limit)
        if status:
            query = query.where(StoreRequestModel.status == status)
        return [_entity(m) for m in (await self._session.execute(query)).scalars().all()]

    async def decide(
        self,
        request_id: UUID,
        *,
        status: str,
        note: str | None,
        by_email: str,
        created_store_id: UUID | None = None,
        idempotency_key: str | None = None,
    ) -> bool:
        result = await self._session.execute(
            update(StoreRequestModel)
            .where(StoreRequestModel.id == request_id, StoreRequestModel.status == STATUS_OPEN)
            .values(
                status=status,
                decision_note=note,
                decided_by_email=by_email,
                decided_at=datetime.now(UTC),
                created_store_id=created_store_id,
                idempotency_key=idempotency_key,
            )
        )
        return (result.rowcount or 0) > 0
