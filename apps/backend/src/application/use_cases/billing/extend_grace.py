from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.entities.store_access import AccessLevel
from src.domain.repositories.billing_audit_log_repository import IBillingAuditLogRepository
from src.domain.repositories.store_repository import IStoreRepository

MAX_EXTENSION_DAYS = 60


@dataclass
class ExtendGraceInput:
    store_id: UUID
    days: int
    reason: str
    admin_id: UUID
    admin_email: str


@dataclass
class ExtendGraceResult:
    grace_ends_at: datetime


class ExtendGraceUseCase:
    """El admin da mas dias de gracia, con motivo (PLAN.md §8, P9).

    Sirve para errores nuestros o acuerdos con el cliente. Si la tienda ya estaba
    en consulta vuelve a tener acceso completo hasta la nueva fecha (queda en
    mora: el pago sigue pendiente). Una tienda bloqueada o archivada no se toca
    por aqui. Queda en billing_audit_log.
    """

    def __init__(self, store_repo: IStoreRepository, audit_repo: IBillingAuditLogRepository):
        self._store_repo = store_repo
        self._audit_repo = audit_repo

    async def execute(self, data: ExtendGraceInput, now: datetime | None = None) -> ExtendGraceResult:
        if not 1 <= data.days <= MAX_EXTENSION_DAYS:
            raise ApplicationError(f"Los días de gracia deben estar entre 1 y {MAX_EXTENSION_DAYS}")
        now = now or datetime.now(UTC)
        store = await self._store_repo.get_by_id(data.store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")
        access = store.access(now)
        if access.level in (AccessLevel.BLOCKED, AccessLevel.ARCHIVED):
            raise ConflictError("La tienda está bloqueada o archivada: reactívala con un pago")

        current_deadline = store.grace_deadline if store.subscription_status == "past_due" else None
        base = max(current_deadline, now) if current_deadline else now
        grace_ends_at = base + timedelta(days=data.days)

        await self._store_repo.update_subscription(
            store.id,
            subscription_status="past_due",
            grace_period_started_at=store.grace_period_started_at or now,
            grace_ends_at=grace_ends_at,
        )
        if store.access_status != "active":
            await self._store_repo.update_access_status(store.id, "active")

        await self._audit_repo.save(
            BillingAuditLogEntry.create(
                store_id=store.id,
                changed_by=data.admin_id,
                changed_by_email=data.admin_email,
                reason=data.reason,
                old_values={
                    "subscription_status": store.subscription_status,
                    "access_status": store.access_status,
                    "grace_ends_at": current_deadline.isoformat() if current_deadline else None,
                },
                new_values={"subscription_status": "past_due", "grace_ends_at": grace_ends_at.isoformat()},
            )
        )
        return ExtendGraceResult(grace_ends_at=grace_ends_at)
