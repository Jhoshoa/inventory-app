"""Corregir el vencimiento de una tienda (docs/planes-v2/PLAN.md §3.1).

Cambia la fecha y el estado juntos, con la misma regla que un pago (sin monto):
- En prueba: cambia el fin de la prueba.
- Si no: nueva fecha de cobro, estado activo, sin gracia, acceso completo; se
  aplican las ventas en espera y, si estaba restringida, sale el correo
  "Tu tienda está activa de nuevo".
Solo desde hoy hasta 13 meses adelante: un error de tipeo no regala años.
"""

import logging
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.application.ports.email_sender import BillingNoticeKind
from src.application.use_cases.billing.billing_notices import DueNotice
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.entities.store_access import AccessLevel
from src.domain.repositories.billing_audit_log_repository import IBillingAuditLogRepository
from src.domain.repositories.store_repository import IStoreRepository

logger = logging.getLogger(__name__)

BILLING_TZ = ZoneInfo("America/La_Paz")
MAX_DAYS_AHEAD = 400  # ~13 meses
REASON = "due_date_corrected"


def end_of_day(day: date) -> datetime:
    """El día elegido vence a las 23:59:59 de Bolivia."""
    return datetime.combine(day, time(23, 59, 59), tzinfo=BILLING_TZ).astimezone(UTC)


@dataclass
class SetDueDateInput:
    store_id: UUID
    day: date
    reason: str
    admin_id: UUID
    admin_email: str


@dataclass
class SetDueDateResult:
    field: str  # "trial_expires_at" | "next_billing_date"
    before: datetime | None
    after: datetime
    reactivated: bool
    held_sales_applied: int = 0


class SetDueDateUseCase:
    def __init__(
        self,
        store_repo: IStoreRepository,
        audit_repo: IBillingAuditLogRepository,
        sync_repo=None,
        notifier=None,
    ):
        self._stores = store_repo
        self._audit = audit_repo
        self._sync = sync_repo
        self._notifier = notifier

    async def execute(self, data: SetDueDateInput, now: datetime | None = None) -> SetDueDateResult:
        now = now or datetime.now(UTC)
        reason = (data.reason or "").strip()
        if len(reason) < 3:
            raise ApplicationError("Escribe el motivo")
        today = now.astimezone(BILLING_TZ).date()
        if data.day < today:
            raise ApplicationError("La fecha no puede ser anterior a hoy")
        if data.day > today + timedelta(days=MAX_DAYS_AHEAD):
            raise ApplicationError("Como máximo 13 meses desde hoy")

        store = await self._stores.get_by_id(data.store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")
        if store.billing_exempt:
            raise ConflictError("La tienda no tiene cobro: no vence")
        access = store.access(now)
        if access.level is AccessLevel.BLOCKED:
            raise ConflictError("La tienda está bloqueada: desbloquéala primero")

        new_date = end_of_day(data.day)
        if store.subscription_status == "trial":
            before = store.trial_expires_at
            await self._stores.set_trial_end(store.id, new_date)
            await self._log(data, store, "trial_expires_at", before, new_date)
            return SetDueDateResult("trial_expires_at", before, new_date, reactivated=False)

        before = store.next_billing_date
        restricted = access.level is not AccessLevel.FULL or store.subscription_status != "active"
        await self._stores.update_subscription(
            store.id, subscription_status="active", next_billing_date=new_date, clear_grace_period=True
        )
        # Igual que el pago: limpia consulta, suspensión y archivo.
        await self._stores.update_access_status(store.id, "active")
        await self._log(data, store, "next_billing_date", before, new_date)

        held = 0
        if restricted and self._sync is not None:
            try:
                held = await self._sync.apply_held_changes(store.id)
            except Exception:
                logger.exception("No se pudieron aplicar las ventas en espera al reactivar %s", store.id)
        if restricted and self._notifier is not None:
            try:
                await self._notifier.notify(
                    store, DueNotice(BillingNoticeKind.REACTIVATED, f"due_date:{data.day.isoformat()}", new_date)
                )
            except Exception:
                logger.exception("No se pudo enviar el correo de reactivacion a %s", store.id)
        return SetDueDateResult("next_billing_date", before, new_date, reactivated=restricted, held_sales_applied=held)

    async def _log(self, data: SetDueDateInput, store, field: str, before: datetime | None, after: datetime) -> None:
        # Motivo fijo: el dueño ve "Vencimiento ajustado", nunca el motivo libre del personal.
        await self._audit.save(
            BillingAuditLogEntry.create(
                store_id=store.id,
                changed_by=data.admin_id,
                changed_by_email=data.admin_email,
                reason=REASON,
                old_values={"subscription_status": store.subscription_status, field: before.isoformat() if before else None},
                new_values={
                    "subscription_status": store.subscription_status if field == "trial_expires_at" else "active",
                    field: after.isoformat(),
                },
            )
        )
