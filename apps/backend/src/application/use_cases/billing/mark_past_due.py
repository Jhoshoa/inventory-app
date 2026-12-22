from datetime import UTC, datetime, timedelta

from src.config.settings import settings
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.repositories.billing_audit_log_repository import IBillingAuditLogRepository
from src.domain.repositories.store_repository import IStoreRepository


class MarkPastDueUseCase:
    """Pasa a mora las suscripciones cuya fecha de cobro ya paso (PLAN.md §5, P4).

    Antes solo el admin ponia past_due a mano. La gracia corre desde la fecha de
    cobro (no desde que corrio el trabajo) y dura GRACE_PERIOD_DAYS; termina en
    grace_ends_at, que el admin puede extender.

    Solo con READ_ONLY_MODE_ENABLED: apagado, todo queda como antes.
    """

    def __init__(self, store_repo: IStoreRepository, audit_repo: IBillingAuditLogRepository | None = None):
        self._store_repo = store_repo
        self._audit_repo = audit_repo

    async def execute(self, now: datetime | None = None) -> int:
        if not settings.READ_ONLY_MODE_ENABLED:
            return 0
        now = now or datetime.now(UTC)
        overdue = await self._store_repo.list_overdue_active(now)
        for store in overdue:
            started = store.next_billing_date or now
            grace_ends_at = started + timedelta(days=settings.GRACE_PERIOD_DAYS)
            await self._store_repo.update_subscription(
                store.id,
                subscription_status="past_due",
                grace_period_started_at=started,
                grace_ends_at=grace_ends_at,
            )
            if self._audit_repo is not None:
                await self._audit_repo.save(
                    BillingAuditLogEntry.create(
                        store_id=store.id,
                        reason="payment_overdue",
                        old_values={"subscription_status": store.subscription_status},
                        new_values={"subscription_status": "past_due", "grace_ends_at": grace_ends_at.isoformat()},
                    )
                )
        return len(overdue)
