from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.billing_charge import CHARGE_ACTIVE, CHARGE_VOID, BillingCharge, LedgerPayment
from src.domain.entities.plan import PriceLine
from src.domain.repositories.billing_charge_repository import IBillingChargeRepository
from src.infrastructure.database.models.billing_charge_model import BillingChargeLineModel, BillingChargeModel
from src.infrastructure.database.models.billing_payment_model import BillingPaymentModel


def _aware(value):
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


class BillingChargeRepository(IBillingChargeRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def add_if_new(self, charge: BillingCharge) -> bool:
        # Savepoint: la clave única (o el índice del período vigente) rechaza el repetido
        # sin deshacer el resto de la transacción.
        try:
            async with self._session.begin_nested():
                self._session.add(
                    BillingChargeModel(
                        id=charge.id,
                        store_id=charge.store_id,
                        kind=charge.kind,
                        concept=charge.concept,
                        period_start=charge.period_start,
                        period_end=charge.period_end,
                        amount=charge.amount,
                        status=charge.status,
                        source_payment_id=charge.source_payment_id,
                        idempotency_key=charge.idempotency_key,
                        note=charge.note,
                        created_by_email=charge.created_by_email,
                        created_at=charge.created_at,
                    )
                )
                await self._session.flush()
                for position, line in enumerate(charge.lines):
                    self._session.add(
                        BillingChargeLineModel(
                            charge_id=charge.id,
                            position=position,
                            kind=line.kind,
                            concept=line.concept,
                            quantity=line.quantity,
                            unit_price=line.unit_price,
                            amount=line.amount,
                        )
                    )
                await self._session.flush()
        except IntegrityError:
            return False
        return True

    async def get(self, charge_id: UUID) -> BillingCharge | None:
        model = await self._session.get(BillingChargeModel, charge_id)
        if model is None:
            return None
        return (await self._with_lines([model]))[0]

    async def list_by_store(self, store_id: UUID, limit: int = 100) -> list[BillingCharge]:
        rows = (
            await self._session.execute(
                select(BillingChargeModel)
                .where(BillingChargeModel.store_id == store_id)
                .order_by(BillingChargeModel.created_at.desc(), BillingChargeModel.period_start.desc())
                .limit(limit)
            )
        ).scalars().all()
        return await self._with_lines(list(rows))

    async def void(self, charge_id: UUID, *, reason: str, at: datetime) -> bool:
        result = await self._session.execute(
            update(BillingChargeModel)
            .where(BillingChargeModel.id == charge_id, BillingChargeModel.status == CHARGE_ACTIVE)
            .values(status=CHARGE_VOID, voided_at=at, void_reason=reason)
        )
        return (result.rowcount or 0) > 0

    async def void_for_payment(self, payment_id: UUID, *, reason: str, at: datetime) -> int:
        result = await self._session.execute(
            update(BillingChargeModel)
            .where(BillingChargeModel.source_payment_id == payment_id, BillingChargeModel.status == CHARGE_ACTIVE)
            .values(status=CHARGE_VOID, voided_at=at, void_reason=reason)
        )
        return result.rowcount or 0

    async def ledger_payments(self, store_id: UUID) -> list[LedgerPayment]:
        rows = (
            await self._session.execute(
                select(BillingPaymentModel.amount, BillingPaymentModel.paid_at).where(
                    BillingPaymentModel.store_id == store_id,
                    BillingPaymentModel.in_ledger.is_(True),
                    BillingPaymentModel.status == "confirmed",
                )
            )
        ).all()
        return [LedgerPayment(amount=row.amount, paid_at=_aware(row.paid_at)) for row in rows]

    async def _with_lines(self, models: list[BillingChargeModel]) -> list[BillingCharge]:
        if not models:
            return []
        lines = (
            await self._session.execute(
                select(BillingChargeLineModel)
                .where(BillingChargeLineModel.charge_id.in_([m.id for m in models]))
                .order_by(BillingChargeLineModel.charge_id, BillingChargeLineModel.position)
            )
        ).scalars().all()
        by_charge: dict[UUID, list[PriceLine]] = {}
        for line in lines:
            by_charge.setdefault(line.charge_id, []).append(
                PriceLine(line.kind, line.concept, line.quantity, line.unit_price, line.amount)
            )
        return [
            BillingCharge(
                id=m.id,
                store_id=m.store_id,
                kind=m.kind,
                concept=m.concept,
                amount=m.amount,
                created_by_email=m.created_by_email,
                created_at=_aware(m.created_at),
                lines=tuple(by_charge.get(m.id, ())),
                period_start=_aware(m.period_start),
                period_end=_aware(m.period_end),
                status=m.status,
                source_payment_id=m.source_payment_id,
                idempotency_key=m.idempotency_key,
                note=m.note,
                voided_at=_aware(m.voided_at),
                void_reason=m.void_reason,
            )
            for m in models
        ]
