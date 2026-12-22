"""Avisos por correo del ciclo de cobro (PLAN.md §9).

La franja en la app es el aviso principal; el correo es extra. Cada aviso sale
una sola vez por (tienda, tipo, periodo) aunque el trabajo corra dos veces.
"""

import logging
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from src.application.ports.email_sender import BillingNotice, BillingNoticeKind, IEmailSender
from src.config.settings import settings
from src.domain.entities.store import Store
from src.domain.entities.store_access import AccessLevel
from src.domain.repositories.billing_notification_repository import IBillingNotificationRepository
from src.domain.repositories.store_repository import IStoreRepository
from src.domain.repositories.user_repository import IUserRepository

logger = logging.getLogger(__name__)

SOON = timedelta(days=7)
TOMORROW = timedelta(days=1)


@dataclass(frozen=True)
class DueNotice:
    kind: BillingNoticeKind
    # Identifica el periodo: el mismo aviso no se repite para la misma fecha.
    period: str
    date: datetime | None


def _period(value: datetime | None) -> str:
    return value.astimezone(UTC).date().isoformat() if value else "unknown"


def due_notice(store: Store, now: datetime) -> DueNotice | None:
    """El aviso mas urgente que le toca hoy a la tienda (o ninguno).

    Si el trabajo no corrio algun dia, el aviso sale en la siguiente corrida:
    se mira una ventana ("faltan 7 dias o menos"), no un dia exacto.
    """
    access = store.access(now)
    if access.level is AccessLevel.FULL:
        if store.subscription_status == "trial" and store.trial_expires_at is not None:
            left = store.trial_expires_at - now
            if timedelta(0) < left <= TOMORROW:
                return DueNotice(BillingNoticeKind.TRIAL_ENDS_TOMORROW, _period(store.trial_expires_at), store.trial_expires_at)
            if timedelta(0) < left <= SOON:
                return DueNotice(BillingNoticeKind.TRIAL_ENDING_SOON, _period(store.trial_expires_at), store.trial_expires_at)
        deadline = store.grace_deadline
        if deadline is not None:
            if deadline - now <= TOMORROW:
                return DueNotice(BillingNoticeKind.GRACE_ENDS_TOMORROW, _period(deadline), deadline)
            started = store.grace_period_started_at or store.next_billing_date
            return DueNotice(BillingNoticeKind.PAYMENT_OVERDUE, _period(started), deadline)
        return None

    if access.level is AccessLevel.READ_ONLY:
        # El trabajo de archivo cuenta desde suspended_at, solo en tiendas suspendidas.
        if store.access_status == "suspended" and store.suspended_at is not None:
            archive_at = store.suspended_at + timedelta(days=settings.STORE_ARCHIVE_AFTER_SUSPENDED_DAYS)
            if archive_at - now <= SOON:
                return DueNotice(BillingNoticeKind.ARCHIVE_SOON, _period(archive_at), archive_at)
        return DueNotice(BillingNoticeKind.READ_ONLY, _period(access.since), access.since)

    return None


class BillingNotifier:
    """Envia un aviso a quien paga (correo de facturacion o los duenos activos),
    una sola vez por periodo."""

    def __init__(
        self,
        user_repo: IUserRepository,
        notification_repo: IBillingNotificationRepository,
        email_sender: IEmailSender,
    ):
        self._user_repo = user_repo
        self._notifications = notification_repo
        self._sender = email_sender

    @property
    def enabled(self) -> bool:
        return self._sender.enabled

    async def _recipients(self, store: Store) -> list[str]:
        if store.billing_email and store.billing_email.strip():
            return [store.billing_email.strip()]
        users = await self._user_repo.list_active_by_store(store.id)
        return sorted({user.email for user in users if user.role == "owner" and user.email})

    async def notify(self, store: Store, notice: DueNotice) -> bool:
        """True si el correo salio ahora; False si ya se habia enviado o no hay a quien."""
        if not self._sender.enabled:
            return False
        recipients = await self._recipients(store)
        if not recipients:
            return False
        async with self._notifications.reserve(store.id, notice.kind.value, notice.period) as reserved:
            if not reserved:
                return False
            for email in recipients:
                await self._sender.send_billing_notice(
                    to_email=email,
                    notice=BillingNotice(kind=notice.kind, store_name=store.name, date=notice.date),
                )
        return True


class SendBillingNoticesUseCase:
    """Trabajo diario: manda los avisos que tocan hoy. Solo con el modo consulta
    encendido (apagado, una tienda sin pagar no puede entrar y los avisos no
    tendrian sentido)."""

    def __init__(self, store_repo: IStoreRepository, notifier: BillingNotifier):
        self._store_repo = store_repo
        self._notifier = notifier

    async def execute(self, now: datetime | None = None) -> int:
        if not settings.READ_ONLY_MODE_ENABLED or not self._notifier.enabled:
            return 0
        now = now or datetime.now(UTC)
        sent = 0
        for store in await self._store_repo.list_for_billing_notices():
            notice = due_notice(store, now)
            if notice is None:
                continue
            try:
                if await self._notifier.notify(store, notice):
                    sent += 1
            except Exception:
                # Un correo que no sale no frena a las demas tiendas; se reintenta manana.
                logger.exception("No se pudo enviar el aviso %s a la tienda %s", notice.kind, store.id)
        return sent
