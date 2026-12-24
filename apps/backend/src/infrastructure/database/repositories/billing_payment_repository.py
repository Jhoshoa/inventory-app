from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select, update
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
                        method=payment.method,
                        internal_note=payment.internal_note,
                        status=payment.status,
                        in_ledger=payment.in_ledger,
                        previous_next_billing_date=payment.previous_next_billing_date,
                        previous_state=payment.previous_state,
                    )
                )
        except IntegrityError:
            return False
        return True

    async def get_by_id(self, payment_id: UUID) -> BillingPayment | None:
        model = await self._session.get(BillingPaymentModel, payment_id)
        return self._to_entity(model) if model else None

    async def latest_confirmed(self, store_id: UUID) -> BillingPayment | None:
        result = await self._session.execute(
            select(BillingPaymentModel)
            .where(BillingPaymentModel.store_id == store_id, BillingPaymentModel.status == "confirmed")
            .order_by(BillingPaymentModel.created_at.desc())
            .limit(1)
        )
        model = result.scalar_one_or_none()
        return self._to_entity(model) if model else None

    async def mark_voided(self, payment_id: UUID, *, by: UUID, by_email: str, reason: str, at: datetime) -> bool:
        # Solo si sigue confirmado: dos anulaciones a la vez no pasan las dos.
        result = await self._session.execute(
            update(BillingPaymentModel)
            .where(BillingPaymentModel.id == payment_id, BillingPaymentModel.status == "confirmed")
            .values(status="voided", voided_at=at, voided_by=by, voided_by_email=by_email, void_reason=reason)
        )
        await self._session.flush()
        return result.rowcount == 1

    async def list_by_store(self, store_id: UUID, limit: int = 20) -> list[BillingPayment]:
        result = await self._session.execute(
            select(BillingPaymentModel)
            .where(BillingPaymentModel.store_id == store_id)
            # Orden en que se registraron: el primero es el "último pago", el único que se puede anular.
            .order_by(BillingPaymentModel.created_at.desc(), BillingPaymentModel.id.desc())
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
            method=model.method,
            internal_note=model.internal_note,
            status=model.status or "confirmed",
            previous_next_billing_date=_aware(model.previous_next_billing_date),
            previous_state=model.previous_state,
            voided_at=_aware(model.voided_at),
            voided_by=model.voided_by,
            voided_by_email=model.voided_by_email,
            void_reason=model.void_reason,
            in_ledger=bool(model.in_ledger),
        )
