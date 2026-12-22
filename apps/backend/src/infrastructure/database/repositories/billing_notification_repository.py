from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.repositories.billing_notification_repository import IBillingNotificationRepository
from src.infrastructure.database.models.billing_notification_model import BillingNotificationModel


class BillingNotificationRepository(IBillingNotificationRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    @asynccontextmanager
    async def reserve(self, store_id: UUID, kind: str, period: str) -> AsyncIterator[bool]:
        already_sent = await self._session.scalar(
            select(BillingNotificationModel.id).where(
                BillingNotificationModel.store_id == store_id,
                BillingNotificationModel.kind == kind,
                BillingNotificationModel.period == period,
            )
        )
        if already_sent is not None:
            yield False
            return

        savepoint = await self._session.begin_nested()
        try:
            self._session.add(BillingNotificationModel(store_id=store_id, kind=kind, period=period))
            await self._session.flush()
        except IntegrityError:
            # Otro worker lo aparto al mismo tiempo.
            await savepoint.rollback()
            yield False
            return

        try:
            yield True
        except BaseException:
            await savepoint.rollback()
            raise
        else:
            await savepoint.commit()
