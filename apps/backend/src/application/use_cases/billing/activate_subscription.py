import calendar
import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.application.ports.email_sender import BillingNoticeKind
from src.application.use_cases.billing.billing_notices import BillingNotifier, DueNotice
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.application.use_cases.billing.billing_state import snapshot_billing_state
from src.domain.entities.billing_payment import PAYMENT_METHODS, BillingPayment
from src.domain.entities.store import Store
from src.domain.entities.store_access import AccessLevel
from src.domain.repositories.billing_audit_log_repository import IBillingAuditLogRepository
from src.domain.entities.payment_request import REQUEST_PAID
from src.domain.repositories.billing_payment_repository import IBillingPaymentRepository
from src.domain.repositories.payment_request_repository import IPaymentRequestRepository
from src.domain.repositories.store_repository import IStoreRepository
from src.domain.repositories.sync_repository import ISyncRepository

logger = logging.getLogger(__name__)

MAX_MONTHS = 12


@dataclass
class ActivateSubscriptionInput:
    store_id: UUID
    reference: str
    amount: Decimal
    recorded_by: UUID | None
    recorded_by_email: str
    months: int = 1
    currency: str = "BOB"
    paid_at: datetime | None = None
    method: str | None = None
    internal_note: str | None = None


@dataclass
class ActivateSubscriptionResult:
    already_applied: bool
    next_billing_date: datetime | None
    held_sales_applied: int = 0


def add_months(value: datetime, months: int) -> datetime:
    """Mismo dia del mes siguiente; si no existe (31 -> febrero), el ultimo dia."""
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return value.replace(year=year, month=month, day=day)


def billing_period_start(store: Store, paid_at: datetime) -> datetime:
    """Desde cuando corre el periodo pagado (D-S2).

    - Con acceso completo (al dia, en gracia o pagando antes) se mantiene su
      fecha de siempre: no se regalan ni se pierden dias.
    - En prueba vigente, el pago empieza cuando termina la prueba.
    - En consulta o archivada, el mes nuevo empieza el dia del pago.
    """
    if store.access(paid_at).level is AccessLevel.FULL:
        if store.subscription_status in ("active", "past_due") and store.next_billing_date is not None:
            return store.next_billing_date
        if store.subscription_status == "trial" and store.trial_expires_at is not None:
            return max(store.trial_expires_at, paid_at)
    return paid_at


class ActivateSubscriptionUseCase:
    """Registra un pago confirmado y deja la tienda al dia (PLAN.md §8).

    Lo usa el admin hoy y lo usara la pasarela de pagos manana. Es idempotente:
    con la misma referencia, la segunda vez no cambia nada. Reactiva desde
    cualquier nivel salvo bloqueada (eso lo decide el admin aparte). Luego
    aplica las ventas sin conexion que quedaron en espera.
    """

    def __init__(
        self,
        store_repo: IStoreRepository,
        audit_repo: IBillingAuditLogRepository,
        payment_repo: IBillingPaymentRepository,
        sync_repo: ISyncRepository | None = None,
        notifier: BillingNotifier | None = None,
        request_repo: IPaymentRequestRepository | None = None,
        charge_repo=None,
        quoter=None,
    ):
        self._store_repo = store_repo
        self._audit_repo = audit_repo
        self._payment_repo = payment_repo
        self._sync_repo = sync_repo
        self._notifier = notifier
        self._request_repo = request_repo
        # Fase 5b: con los dos, cada mes pagado queda como un cargo con sus líneas.
        self._charge_repo = charge_repo
        self._quoter = quoter

    async def execute(self, data: ActivateSubscriptionInput) -> ActivateSubscriptionResult:
        reference = data.reference.strip()
        if not reference:
            raise ApplicationError("La referencia del pago es obligatoria")
        if not 1 <= data.months <= MAX_MONTHS:
            raise ApplicationError(f"Los meses pagados deben estar entre 1 y {MAX_MONTHS}")
        if data.amount <= 0:
            raise ApplicationError("El monto debe ser mayor a cero")

        store = await self._store_repo.get_by_id(data.store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")

        existing = await self._payment_repo.get_by_reference(store.id, reference)
        if existing is not None:
            if existing.is_voided:
                raise ConflictError(
                    "Esa referencia es de un pago anulado. Registra el pago corregido con otra referencia "
                    f"(por ejemplo {reference}-2)."
                )
            return ActivateSubscriptionResult(already_applied=True, next_billing_date=store.next_billing_date)
        if data.method is not None and data.method not in PAYMENT_METHODS:
            raise ApplicationError("Método de pago no válido")

        if store.billing_exempt:
            raise ConflictError("La tienda está exenta de cobro: quítale la exención antes de registrar un pago")

        paid_at = data.paid_at or datetime.now(UTC)
        access = store.access(paid_at)
        if access.level is AccessLevel.BLOCKED:
            raise ConflictError("La tienda está bloqueada: desbloquéala antes de registrar el pago")

        start = billing_period_start(store, paid_at)
        charges = None
        if self._charge_repo is not None and self._quoter is not None:
            from src.application.use_cases.billing.account import period_charges

            charges = await period_charges(
                store, start=start, months=data.months, paid_at=paid_at, quoter=self._quoter, by_email=data.recorded_by_email
            )

        payment = BillingPayment.create(
            store_id=store.id,
            reference=reference,
            amount=data.amount,
            currency=data.currency.upper(),
            months=data.months,
            paid_at=paid_at,
            recorded_by=data.recorded_by,
            recorded_by_email=data.recorded_by_email,
            method=data.method,
            internal_note=data.internal_note,
            previous_next_billing_date=store.next_billing_date,
            previous_state=snapshot_billing_state(store),
        )
        payment.in_ledger = charges is not None
        if not await self._payment_repo.add_if_new(payment):
            # Otro proceso registro el mismo pago al mismo tiempo.
            refreshed = await self._store_repo.get_by_id(store.id)
            return ActivateSubscriptionResult(
                already_applied=True, next_billing_date=refreshed.next_billing_date if refreshed else None
            )

        for charge in charges or ():
            charge.source_payment_id = payment.id
            # Si ese mes ya tenía su cargo (no debería), no se cobra dos veces.
            await self._charge_repo.add_if_new(charge)

        next_billing_date = add_months(start, data.months)
        await self._store_repo.update_subscription(
            store.id,
            subscription_status="active",
            next_billing_date=next_billing_date,
            clear_grace_period=True,
        )
        # Limpia read_only_since, suspended_at y archived_at: vuelve el acceso completo.
        await self._store_repo.update_access_status(store.id, "active")

        await self._audit_repo.save(
            BillingAuditLogEntry.create(
                store_id=store.id,
                changed_by=data.recorded_by,
                changed_by_email=data.recorded_by_email,
                reason="payment_confirmed",
                old_values={
                    "subscription_status": store.subscription_status,
                    "access_level": access.level.value,
                    "next_billing_date": store.next_billing_date.isoformat() if store.next_billing_date else None,
                },
                new_values={
                    "subscription_status": "active",
                    "next_billing_date": next_billing_date.isoformat(),
                    "reference": reference,
                    "amount": str(data.amount),
                    "currency": payment.currency,
                    "months": data.months,
                },
            )
        )

        if self._request_repo is not None:
            # La solicitud de "Pagar ahora" se cierra sola con el pago.
            open_request = await self._request_repo.open_for_store(store.id)
            if open_request is not None:
                await self._request_repo.close(
                    open_request.id, status=REQUEST_PAID, by=data.recorded_by, note=None, payment_id=payment.id
                )

        held = 0
        if self._sync_repo is not None:
            # Cada venta tiene su propio savepoint; si no hay jornada abierta siguen
            # en espera y entran al abrirla. Un fallo aqui no deshace el pago.
            try:
                held = await self._sync_repo.apply_held_changes(store.id)
            except Exception:
                logger.exception("No se pudieron aplicar las ventas en espera al reactivar %s", store.id)

        if self._notifier is not None:
            # "Tu tienda esta activa de nuevo", uno por pago. Si el correo falla, el pago sigue.
            try:
                await self._notifier.notify(
                    store, DueNotice(BillingNoticeKind.REACTIVATED, f"payment:{reference}", next_billing_date)
                )
            except Exception:
                logger.exception("No se pudo enviar el correo de reactivacion a %s", store.id)

        return ActivateSubscriptionResult(
            already_applied=False, next_billing_date=next_billing_date, held_sales_applied=held
        )
