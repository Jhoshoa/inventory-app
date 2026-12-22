from datetime import UTC
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.billing_payment import BillingPayment
from src.domain.repositories.billing_payment_repository import IBillingPaymentRepository
from src.infrastructure.database.models.billing_payment_model import BillingPaymentModel


def _aware(value):
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


class BillingPaymentRepository(IBillingPaymentRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def get_by_reference(self, store_id: UUID, reference: str) -> BillingPayment | None:
        result = await self._session.execute(
            select(BillingPaymentModel).where(
                BillingPaymentModel.store_id == store_id,
                BillingPaymentModel.reference == reference,
            )
        )
        model = result.scalar_one_or_none()
        return self._to_entity(model) if model else None

    async def add_if_new(self, payment: BillingPayment) -> bool:
        # Savepoint: si otro proceso registro la misma referencia a la vez, la clave
        # unica lo rechaza sin deshacer el resto de la transaccion.
        try:
            async with self._session.begin_nested():
                self._session.add(
                    BillingPaymentModel(
                        id=payment.id,
                        store_id=payment.store_id,
                        reference=payment.reference,
                        amount=payment.amount,
                        currency=payment.currency,
                        months=payment.months,
                        paid_at=payment.paid_at,
                        recorded_by=payment.recorded_by,
                        recorded_by_email=payment.recorded_by_email,
                        created_at=payment.created_at,
                    )
                )
        except IntegrityError:
            return False
        return True

    async def list_by_store(self, store_id: UUID, limit: int = 20) -> list[BillingPayment]:
        result = await self._session.execute(
            select(BillingPaymentModel)
            .where(BillingPaymentModel.store_id == store_id)
            .order_by(BillingPaymentModel.paid_at.desc())
            .limit(limit)
        )
        return [self._to_entity(model) for model in result.scalars()]

    @staticmethod
    def _to_entity(model: BillingPaymentModel) -> BillingPayment:
        return BillingPayment(
            id=model.id,
            store_id=model.store_id,
            reference=model.reference,
            amount=model.amount,
            currency=model.currency,
            months=model.months,
            paid_at=_aware(model.paid_at),
            recorded_by=model.recorded_by,
            recorded_by_email=model.recorded_by_email,
            created_at=_aware(model.created_at),
        )
