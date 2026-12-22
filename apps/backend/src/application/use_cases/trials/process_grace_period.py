from datetime import UTC, datetime

from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.entities.store_access import AccessReason
from src.domain.repositories.billing_audit_log_repository import (
    IBillingAuditLogRepository,
)
from src.domain.repositories.store_repository import IStoreRepository


class ProcessGracePeriodUseCase:
    """Suspende tiendas en past_due que superaron el periodo de gracia.

    Solo cambia store.access_status = 'suspended' y subscription_status = 'expired'.
    No toca user.is_active.

    Se ejecuta una vez al dia via cron (8:00 AM UTC).
    """

    def __init__(
        self,
        store_repo: IStoreRepository,
        audit_repo: IBillingAuditLogRepository | None = None,
    ):
        self._store_repo = store_repo
        self._audit_repo = audit_repo

    async def execute(self) -> int:
        now = datetime.now(UTC)
        # La regla de acceso decide el corte: respeta grace_ends_at (y su extension).
        expired_stores = [
            store
            for store in await self._store_repo.list_past_due()
            if store.access(now).reason is AccessReason.GRACE_EXPIRED
        ]
        if not expired_stores:
            return 0

        store_ids = [store.id for store in expired_stores]
        # Primero el corte exacto (cuando vencio, no cuando corrio el trabajo):
        # las ventas sin conexion posteriores quedan en espera.
        for store in expired_stores:
            since = store.access(now).since
            if since is not None:
                await self._store_repo.mark_read_only_since(store.id, since)
        await self._store_repo.batch_update_expired(store_ids, "suspended", "expired")

        if self._audit_repo is not None:
            for store in expired_stores:
                await self._audit_repo.save(
                    BillingAuditLogEntry.create(
                        store_id=store.id,
                        reason="grace_period_expired",
                        old_values={"subscription_status": store.subscription_status, "access_status": store.access_status},
                        new_values={"subscription_status": "expired", "access_status": "suspended"},
                    )
                )

        return len(store_ids)
