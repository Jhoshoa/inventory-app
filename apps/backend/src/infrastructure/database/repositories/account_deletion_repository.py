"""Pedidos de borrado de cuenta (fase B2)."""

from dataclasses import fields
from datetime import UTC
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.account_deletion import STATUS_PENDING, AccountDeletionRequest
from src.infrastructure.database.models.account_deletion_request_model import AccountDeletionRequestModel

_FIELDS = [f.name for f in fields(AccountDeletionRequest)]
_DATES = (
    "requested_at",
    "scheduled_for",
    "cancelled_at",
    "decided_at",
    "exported_at",
    "completed_at",
    "auth_deleted_at",
)


def _aware(value):
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


def _entity(model: AccountDeletionRequestModel) -> AccountDeletionRequest:
    data = {name: getattr(model, name) for name in _FIELDS}
    for name in _DATES:
        data[name] = _aware(data[name])
    data["store_ids"] = list(model.store_ids or [])
    return AccountDeletionRequest(**data)


class AccountDeletionRepository:
    def __init__(self, session: AsyncSession):
        self._session = session

    async def add_if_new(self, request: AccountDeletionRequest) -> bool:
        """False si la persona ya tiene uno abierto (índice parcial: dos toques, un pedido)."""
        try:
            async with self._session.begin_nested():
                self._session.add(AccountDeletionRequestModel(**{name: getattr(request, name) for name in _FIELDS}))
                await self._session.flush()
        except IntegrityError:
            return False
        return True

    async def get(self, request_id: UUID) -> AccountDeletionRequest | None:
        model = await self._session.get(AccountDeletionRequestModel, request_id)
        if model is not None:
            await self._session.refresh(model)
        return _entity(model) if model else None

    async def get_for_update(self, request_id: UUID) -> AccountDeletionRequest | None:
        model = (
            await self._session.execute(
                select(AccountDeletionRequestModel)
                .where(AccountDeletionRequestModel.id == request_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        return _entity(model) if model else None

    async def pending_for_user(self, user_id: UUID) -> AccountDeletionRequest | None:
        model = (
            await self._session.execute(
                select(AccountDeletionRequestModel).where(
                    AccountDeletionRequestModel.user_id == user_id,
                    AccountDeletionRequestModel.status == STATUS_PENDING,
                )
            )
        ).scalar_one_or_none()
        return _entity(model) if model else None

    async def latest_for_user(self, user_id: UUID) -> AccountDeletionRequest | None:
        model = (
            await self._session.execute(
                select(AccountDeletionRequestModel)
                .where(AccountDeletionRequestModel.user_id == user_id)
                .order_by(AccountDeletionRequestModel.requested_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        return _entity(model) if model else None

    async def list_by_status(self, status: str | None, limit: int = 200) -> list[AccountDeletionRequest]:
        query = (
            select(AccountDeletionRequestModel)
            .order_by(AccountDeletionRequestModel.requested_at.desc())
            .limit(limit)
        )
        if status:
            query = query.where(AccountDeletionRequestModel.status == status)
        return [_entity(m) for m in (await self._session.execute(query)).scalars().all()]

    async def update_if(self, request_id: UUID, *, from_status: str, **values) -> bool:
        """Cambia solo si sigue en `from_status`: dos pestañas no cancelan y ejecutan a la vez."""
        if "store_ids" in values:
            values["store_ids"] = [str(s) for s in values["store_ids"]]
        result = await self._session.execute(
            update(AccountDeletionRequestModel)
            .where(AccountDeletionRequestModel.id == request_id, AccountDeletionRequestModel.status == from_status)
            .values(**values)
        )
        await self._session.flush()
        return (result.rowcount or 0) > 0

    async def set_values(self, request_id: UUID, **values) -> None:
        await self._session.execute(
            update(AccountDeletionRequestModel).where(AccountDeletionRequestModel.id == request_id).values(**values)
        )
        await self._session.flush()
