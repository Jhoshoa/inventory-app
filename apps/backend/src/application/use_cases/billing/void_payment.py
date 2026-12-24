"""Anular el ultimo pago de una tienda (PLAN.md §6.5).

- Solo el ultimo pago confirmado: cada pago guarda como estaba la tienda antes,
  y deshacer uno del medio dejaria las fechas de los siguientes sin sentido.
- La tienda vuelve exactamente a como estaba antes de ese pago (fecha de cobro,
  gracia, modo consulta). Si con eso queda vencida, los trabajos diarios siguen
  como siempre.
- El pago no se borra: queda anulado, con quien, cuando y por que.
- Las ventas en espera que se aplicaron al pagar no se deshacen.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from src.application.exceptions import ConflictError, NotFoundError
from src.application.use_cases.billing.billing_state import parse_billing_state
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.repositories.billing_audit_log_repository import IBillingAuditLogRepository
from src.domain.repositories.billing_payment_repository import IBillingPaymentRepository
from src.domain.repositories.store_repository import IStoreRepository


@dataclass
class VoidPaymentInput:
    payment_id: UUID
    reason: str
    admin_id: UUID
    admin_email: str


@dataclass
class VoidPaymentResult:
    store_id: UUID
    reference: str
    restored_next_billing_date: datetime | None
    restored_subscription_status: str


class VoidPaymentUseCase:
    def __init__(
        self,
        store_repo: IStoreRepository,
        audit_repo: IBillingAuditLogRepository,
        payment_repo: IBillingPaymentRepository,
        charge_repo=None,
    ):
        self._charge_repo = charge_repo
        self._store_repo = store_repo
        self._audit_repo = audit_repo
        self._payment_repo = payment_repo

    async def execute(self, data: VoidPaymentInput) -> VoidPaymentResult:
        payment = await self._payment_repo.get_by_id(data.payment_id)
        if payment is None:
            raise NotFoundError("Pago no encontrado")
        if payment.is_voided:
            raise ConflictError("Ese pago ya está anulado")
        latest = await self._payment_repo.latest_confirmed(payment.store_id)
        if latest is None or latest.id != payment.id:
            raise ConflictError("Solo se puede anular el último pago de la tienda")
        if payment.previous_state is None:
            raise ConflictError("Este pago es anterior a la anulación y no guarda cómo estaba la tienda")
        store = await self._store_repo.get_by_id(payment.store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")
        if store.billing_exempt:
            raise ConflictError("La tienda está exenta de cobro: no hay pago que anular")
        if store.access_status == "blocked":
            raise ConflictError("La tienda está bloqueada: desbloquéala antes de anular el pago")

        now = datetime.now(UTC)
        if not await self._payment_repo.mark_voided(
            payment.id, by=data.admin_id, by_email=data.admin_email, reason=data.reason, at=now
        ):
            raise ConflictError("Ese pago ya está anulado")

        if self._charge_repo is not None:
            # Los meses que armó ese pago dejan de cobrarse (Fase 5b).
            await self._charge_repo.void_for_payment(payment.id, reason=f"Pago anulado: {data.reason}", at=now)

        state = parse_billing_state(payment.previous_state)
        await self._store_repo.restore_billing_state(store.id, state)

        await self._audit_repo.save(
            BillingAuditLogEntry.create(
                store_id=store.id,
                changed_by=data.admin_id,
                changed_by_email=data.admin_email,
                reason="payment_voided",
                old_values={
                    "subscription_status": store.subscription_status,
                    "next_billing_date": store.next_billing_date.isoformat() if store.next_billing_date else None,
                },
                new_values={
                    "subscription_status": state["subscription_status"],
                    "next_billing_date": (
                        state["next_billing_date"].isoformat() if state["next_billing_date"] else None
                    ),
                    "reference": payment.reference,
                },
            )
        )
        return VoidPaymentResult(
            store_id=store.id,
            reference=payment.reference,
            restored_next_billing_date=state["next_billing_date"],
            restored_subscription_status=state["subscription_status"],
        )
