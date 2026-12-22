from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.payment_request import REQUEST_OPEN, PaymentRequest
from src.domain.repositories.payment_request_repository import IPaymentRequestRepository
from src.infrastructure.database.models.payment_request_model import PaymentRequestModel


def _aware(value):
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


class PaymentRequestRepository(IPaymentRequestRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def open_for_store(self, store_id: UUID) -> PaymentRequest | None:
        result = await self._session.execute(
            select(PaymentRequestModel).where(
                PaymentRequestModel.store_id == store_id, PaymentRequestModel.status == REQUEST_OPEN
            )
        )
        model = result.scalar_one_or_none()
        return self._to_entity(model) if model else None

    async def add_if_none_open(self, request: PaymentRequest) -> bool:
        # Savepoint: si el dueno toca dos veces a la vez, el indice unico parcial
        # rechaza la segunda sin deshacer el resto.
        try:
            async with self._session.begin_nested():
                self._session.add(
                    PaymentRequestModel(
                        id=request.id,
                        store_id=request.store_id,
                        requested_by=request.requested_by,
                        requested_by_email=request.requested_by_email,
                        requested_at=request.requested_at,
                        status=request.status,
                    )
                )
        except IntegrityError:
            return False
        return True

    async def get_by_id(self, request_id: UUID) -> PaymentRequest | None:
        model = await self._session.get(PaymentRequestModel, request_id)
        return self._to_entity(model) if model else None

    async def close(
        self, request_id: UUID, *, status: str, by: UUID | None, note: str | None, payment_id: UUID | None
    ) -> bool:
        result = await self._session.execute(
            update(PaymentRequestModel)
            .where(PaymentRequestModel.id == request_id, PaymentRequestModel.status == REQUEST_OPEN)
            .values(status=status, closed_by=by, closed_at=datetime.now(UTC), note=note, payment_id=payment_id)
        )
        await self._session.flush()
        return result.rowcount == 1

    async def list(self, *, status: str | None = None, limit: int = 100) -> list[PaymentRequest]:
        query = select(PaymentRequestModel)
        if status is not None:
            query = query.where(PaymentRequestModel.status == status)
        query = query.order_by(PaymentRequestModel.requested_at.asc()).limit(limit)
        result = await self._session.execute(query)
        return [self._to_entity(m) for m in result.scalars()]

    @staticmethod
    def _to_entity(model: PaymentRequestModel) -> PaymentRequest:
        return PaymentRequest(
            id=model.id,
            store_id=model.store_id,
            requested_by=model.requested_by,
            requested_by_email=model.requested_by_email,
            requested_at=_aware(model.requested_at),
            status=model.status,
            closed_by=model.closed_by,
            closed_at=_aware(model.closed_at),
            note=model.note,
            payment_id=model.payment_id,
        )
