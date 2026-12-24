import logging
from collections.abc import Awaitable, Callable

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from sqlalchemy.ext.asyncio import AsyncSession

from src.application.use_cases.billing.billing_notices import BillingNotifier, SendBillingNoticesUseCase
from src.application.use_cases.billing.mark_past_due import MarkPastDueUseCase
from src.application.use_cases.trials.archive_stores import ArchiveStoresUseCase
from src.application.use_cases.trials.expire_trials import ExpireTrialsUseCase
from src.application.use_cases.trials.process_grace_period import (
    ProcessGracePeriodUseCase,
)
from src.config.database import AsyncSessionLocal
from src.infrastructure.database.advisory_lock import try_transaction_lock
from src.infrastructure.database.billing_reconciliation import run_daily_billing_reconciliation
from src.infrastructure.database.membership_reconciliation import run_daily_membership_reconciliation
from src.infrastructure.database.stock_reconciliation import run_daily_reconciliation
from src.infrastructure.database.repositories.billing_audit_log_repository import (
    BillingAuditLogRepository,
)
from src.infrastructure.database.repositories.billing_notification_repository import (
    BillingNotificationRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.infrastructure.services.email.factory import build_email_sender

logger = logging.getLogger(__name__)

scheduler = AsyncIOScheduler(timezone="UTC")


JobFactory = Callable[[AsyncSession], Awaitable[int]]


async def run_locked_job(
    name: str,
    job: JobFactory,
    session_factory: Callable[[], AsyncSession] = AsyncSessionLocal,
) -> int | None:
    """Corre `job` en su propia transaccion si este proceso toma el bloqueo.

    Devuelve lo que devuelve el trabajo, o None si otro worker ya lo estaba
    corriendo (o si fallo: el error queda en el log y se hace rollback).
    """
    async with session_factory() as session:
        try:
            if not await try_transaction_lock(session, f"scheduler:{name}"):
                logger.info("scheduler.%s skipped: another worker holds the lock", name)
                await session.rollback()
                return None
            count = await job(session)
            await session.commit()
            logger.info("scheduler.%s count=%s", name, count)
            return count
        except Exception:
            await session.rollback()
            logger.exception("scheduler.%s failed", name)
            return None


async def _expire_trials(session: AsyncSession) -> int:
    return await ExpireTrialsUseCase(StoreRepository(session), BillingAuditLogRepository(session)).execute()


async def _mark_past_due(session: AsyncSession) -> int:
    return await MarkPastDueUseCase(StoreRepository(session), BillingAuditLogRepository(session)).execute()


async def _process_grace_period(session: AsyncSession) -> int:
    return await ProcessGracePeriodUseCase(StoreRepository(session), BillingAuditLogRepository(session)).execute()


async def _archive_stores(session: AsyncSession) -> int:
    return await ArchiveStoresUseCase(StoreRepository(session), BillingAuditLogRepository(session)).execute()


async def _send_billing_notices(session: AsyncSession) -> int:
    notifier = BillingNotifier(UserRepository(session), BillingNotificationRepository(session), build_email_sender())
    return await SendBillingNoticesUseCase(StoreRepository(session), notifier).execute()


async def _run_send_billing_notices() -> None:
    await run_locked_job("send_billing_notices", _send_billing_notices)


async def _run_expire_trials() -> None:
    await run_locked_job("expire_trials", _expire_trials)


async def _run_mark_past_due() -> None:
    await run_locked_job("mark_past_due", _mark_past_due)


async def _run_process_grace_period() -> None:
    await run_locked_job("process_grace_period", _process_grace_period)


async def _run_archive_stores() -> None:
    await run_locked_job("archive_stores", _archive_stores)


async def _run_reconcile_stock() -> None:
    await run_locked_job("reconcile_stock", run_daily_reconciliation)


async def _run_reconcile_memberships() -> None:
    await run_locked_job("reconcile_memberships", run_daily_membership_reconciliation)


async def _run_reconcile_billing() -> None:
    await run_locked_job("reconcile_billing", run_daily_billing_reconciliation)


def start_scheduler() -> None:
    if scheduler.running:
        return
    # Job store en memoria (default): el schedule se re-registra cada vez que
    # arranca la app. No hace falta persistencia porque el cron corre a diario
    # mientras el proceso este vivo; si el proceso estuvo caido justo a la hora
    # programada, misfire_grace_time permite que igual corra poco despues del
    # siguiente arranque.
    scheduler.add_job(
        _run_expire_trials,
        "cron",
        hour=8,
        minute=0,
        id="expire_trials",
        misfire_grace_time=3600,
        replace_existing=True,
    )
    # Antes de procesar la gracia: una suscripcion vencida hace tiempo entra en
    # mora y, si su gracia ya termino, pasa a consulta en el mismo ciclo.
    scheduler.add_job(
        _run_mark_past_due,
        "cron",
        hour=8,
        minute=2,
        id="mark_past_due",
        misfire_grace_time=3600,
        replace_existing=True,
    )
    scheduler.add_job(
        _run_process_grace_period,
        "cron",
        hour=8,
        minute=5,
        id="process_grace_period",
        misfire_grace_time=3600,
        replace_existing=True,
    )
    scheduler.add_job(
        _run_archive_stores,
        "cron",
        hour=8,
        minute=10,
        id="archive_stores",
        misfire_grace_time=3600,
        replace_existing=True,
    )
    # Despues de todos los cambios de estado del dia, para avisar con el estado final.
    scheduler.add_job(
        _run_send_billing_notices,
        "cron",
        hour=8,
        minute=15,
        id="send_billing_notices",
        misfire_grace_time=3600,
        replace_existing=True,
    )
    # Conciliación del stock viejo con product_stock (plan de sucursales §8.1): solo avisa.
    scheduler.add_job(
        _run_reconcile_stock,
        "cron",
        hour=8,
        minute=20,
        id="reconcile_stock",
        misfire_grace_time=3600,
        replace_existing=True,
    )
    # Conciliación de users con memberships (Fase 1c): solo avisa.
    scheduler.add_job(
        _run_reconcile_memberships,
        "cron",
        hour=8,
        minute=25,
        id="reconcile_memberships",
        misfire_grace_time=3600,
        replace_existing=True,
    )
    # Revisión del cobro (Fase 5f): lo esperado contra lo que se cobraría. Solo avisa.
    scheduler.add_job(
        _run_reconcile_billing,
        "cron",
        hour=8,
        minute=30,
        id="reconcile_billing",
        misfire_grace_time=3600,
        replace_existing=True,
    )
    scheduler.start()
    logger.info("scheduler.started")


def stop_scheduler() -> None:
    if scheduler.running:
        scheduler.shutdown(wait=False)
        logger.info("scheduler.stopped")
