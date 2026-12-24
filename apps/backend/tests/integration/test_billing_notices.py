"""Correos del ciclo de cobro (PLAN.md §9): uno por tienda, tipo y periodo, aunque
el trabajo corra dos veces; si el correo no sale, se reintenta en la proxima corrida.
"""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from sqlalchemy import func, select

from src.application.exceptions import EmailDeliveryError
from src.application.ports.email_sender import BillingNoticeKind, IEmailSender
from src.application.use_cases.billing.activate_subscription import (
    ActivateSubscriptionInput,
    ActivateSubscriptionUseCase,
)
from src.application.use_cases.billing.billing_notices import BillingNotifier, SendBillingNoticesUseCase
from src.config.settings import settings
from src.infrastructure.database.models import BillingNotificationModel, StoreModel, UserModel
from src.infrastructure.database.repositories.billing_audit_log_repository import (
    BillingAuditLogRepository,
)
from src.infrastructure.database.repositories.billing_notification_repository import (
    BillingNotificationRepository,
)
from src.infrastructure.database.repositories.billing_payment_repository import (
    BillingPaymentRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.presentation import dependencies
from tests.people import person


class RecordingSender(IEmailSender):
    def __init__(self, *, enabled: bool = True, fail: bool = False):
        self._enabled = enabled
        self.fail = fail
        self.sent: list[tuple[str, BillingNoticeKind, str]] = []

    @property
    def enabled(self) -> bool:
        return self._enabled

    async def send_invitation(self, **_kwargs) -> None:  # pragma: no cover - no se usa aqui
        raise AssertionError

    async def send_billing_notice(self, *, to_email, notice) -> None:
        if self.fail:
            raise EmailDeliveryError("SMTP caido")
        self.sent.append((to_email, notice.kind, notice.store_name))


@pytest.fixture(autouse=True)
def _switch_on(monkeypatch):
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 7)


async def _set_store(db_session, **values) -> None:
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    for key, value in values.items():
        setattr(store, key, value)
    await db_session.commit()


def _notifier(db_session, sender) -> BillingNotifier:
    return BillingNotifier(UserRepository(db_session), BillingNotificationRepository(db_session), sender)


async def _run(db_session, sender) -> int:
    count = await SendBillingNoticesUseCase(StoreRepository(db_session), _notifier(db_session, sender)).execute()
    await db_session.commit()
    return count


async def _owner_email(db_session) -> str:
    user = await db_session.get(UserModel, dependencies.DEV_USER_ID)
    return user.email


async def _rows(db_session) -> int:
    return await db_session.scalar(select(func.count()).select_from(BillingNotificationModel))


async def test_read_only_email_is_sent_once_even_if_the_job_runs_twice(db_session):
    await _set_store(db_session, subscription_status="trial", trial_expires_at=datetime.now(UTC) - timedelta(days=1))
    sender = RecordingSender()

    assert await _run(db_session, sender) == 1
    assert await _run(db_session, sender) == 0

    assert sender.sent == [(await _owner_email(db_session), BillingNoticeKind.READ_ONLY, "Dev Store")]
    assert await _rows(db_session) == 1


async def test_a_new_period_sends_a_new_email(db_session):
    await _set_store(db_session, subscription_status="trial", trial_expires_at=datetime.now(UTC) + timedelta(days=5))
    sender = RecordingSender()
    await _run(db_session, sender)

    # Un dia antes del fin: otro tipo de aviso, otro correo.
    await _set_store(db_session, trial_expires_at=datetime.now(UTC) + timedelta(hours=12))
    await _run(db_session, sender)

    assert [kind for _, kind, _ in sender.sent] == [
        BillingNoticeKind.TRIAL_ENDING_SOON,
        BillingNoticeKind.TRIAL_ENDS_TOMORROW,
    ]


async def test_a_failed_email_is_not_recorded_and_is_retried_next_run(db_session):
    await _set_store(db_session, subscription_status="trial", trial_expires_at=datetime.now(UTC) - timedelta(days=1))
    sender = RecordingSender(fail=True)

    assert await _run(db_session, sender) == 0
    assert await _rows(db_session) == 0

    sender.fail = False
    assert await _run(db_session, sender) == 1
    assert len(sender.sent) == 1


async def test_billing_email_is_used_instead_of_the_owners_when_set(db_session):
    await _set_store(
        db_session,
        subscription_status="trial",
        trial_expires_at=datetime.now(UTC) - timedelta(days=1),
        billing_email="pagos@tienda.bo",
    )
    sender = RecordingSender()

    await _run(db_session, sender)

    assert [to for to, _, _ in sender.sent] == ["pagos@tienda.bo"]


async def test_cashiers_do_not_get_billing_emails(db_session):
    db_session.add_all(
        person(
            id=UUID(int=777),
            email="cajero@tienda.bo",
            full_name="Cajero",
            role="cashier",
            store_id=dependencies.DEV_STORE_ID,
            is_active=True,
        )
    )
    await _set_store(db_session, subscription_status="trial", trial_expires_at=datetime.now(UTC) - timedelta(days=1))
    sender = RecordingSender()

    await _run(db_session, sender)

    assert "cajero@tienda.bo" not in [to for to, _, _ in sender.sent]


async def test_nothing_is_sent_while_the_switch_is_off_or_email_is_disabled(db_session, monkeypatch):
    await _set_store(db_session, subscription_status="trial", trial_expires_at=datetime.now(UTC) - timedelta(days=1))

    assert await _run(db_session, RecordingSender(enabled=False)) == 0
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", False)
    assert await _run(db_session, RecordingSender()) == 0
    assert await _rows(db_session) == 0


async def test_up_to_date_store_gets_no_email(db_session):
    await _set_store(db_session, subscription_status="active", next_billing_date=datetime.now(UTC) + timedelta(days=20))
    sender = RecordingSender()

    assert await _run(db_session, sender) == 0
    assert sender.sent == []


async def _pay(db_session, sender, reference: str):
    result = await ActivateSubscriptionUseCase(
        StoreRepository(db_session),
        BillingAuditLogRepository(db_session),
        BillingPaymentRepository(db_session),
        notifier=_notifier(db_session, sender),
    ).execute(
        ActivateSubscriptionInput(
            store_id=dependencies.DEV_STORE_ID,
            reference=reference,
            amount=Decimal("70.00"),
            recorded_by=dependencies.DEV_USER_ID,
            recorded_by_email="admin@platform.dev",
        )
    )
    await db_session.commit()
    return result


async def test_paying_sends_the_active_again_email_once_per_payment(db_session):
    await _set_store(db_session, subscription_status="trial", trial_expires_at=datetime.now(UTC) - timedelta(days=1))
    sender = RecordingSender()

    await _pay(db_session, sender, "TRX-1")
    await _pay(db_session, sender, "TRX-1")  # el mismo pago otra vez
    await _pay(db_session, sender, "TRX-2")  # otro pago

    assert [kind for _, kind, _ in sender.sent] == [BillingNoticeKind.REACTIVATED, BillingNoticeKind.REACTIVATED]


async def test_a_failing_email_does_not_undo_the_payment(db_session):
    await _set_store(db_session, subscription_status="trial", trial_expires_at=datetime.now(UTC) - timedelta(days=1))

    result = await _pay(db_session, RecordingSender(fail=True), "TRX-3")

    assert result.already_applied is False
    db_session.expire_all()
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    assert store.subscription_status == "active"
