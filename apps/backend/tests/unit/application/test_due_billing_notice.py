"""Que aviso de cobro le toca hoy a cada tienda (PLAN.md §9), con la hora fija."""

from datetime import UTC, datetime, timedelta

import pytest

from src.application.ports.email_sender import BillingNoticeKind as Kind
from src.application.use_cases.billing.billing_notices import due_notice
from src.config.settings import settings
from src.domain.entities.store import Store

NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def _days(monkeypatch):
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 7)
    monkeypatch.setattr(settings, "STORE_ARCHIVE_AFTER_SUSPENDED_DAYS", 90)


def _store(**overrides) -> Store:
    store = Store.create("Tienda")
    for key, value in overrides.items():
        setattr(store, key, value)
    return store


def _kind(**overrides):
    notice = due_notice(_store(**overrides), NOW)
    return notice.kind if notice else None


@pytest.mark.parametrize(
    ("left", "expected"),
    [
        (timedelta(days=10), None),
        (timedelta(days=7), Kind.TRIAL_ENDING_SOON),
        (timedelta(days=3), Kind.TRIAL_ENDING_SOON),
        (timedelta(hours=23), Kind.TRIAL_ENDS_TOMORROW),
    ],
)
def test_trial_notices_by_days_left(left, expected):
    assert _kind(subscription_status="trial", trial_expires_at=NOW + left) is expected


def test_trial_notice_period_is_the_trial_end_date():
    end = NOW + timedelta(days=5)
    notice = due_notice(_store(subscription_status="trial", trial_expires_at=end), NOW)
    assert notice.period == "2026-12-27"
    assert notice.date == end


def test_paid_and_up_to_date_store_gets_no_email():
    assert _kind(subscription_status="active", next_billing_date=NOW + timedelta(days=3)) is None


def test_payment_overdue_when_grace_starts():
    start = NOW - timedelta(days=1)
    notice = due_notice(
        _store(subscription_status="past_due", grace_period_started_at=start, grace_ends_at=start + timedelta(days=7)),
        NOW,
    )
    assert notice.kind is Kind.PAYMENT_OVERDUE
    assert notice.period == "2026-12-21"
    assert notice.date == start + timedelta(days=7)


def test_grace_ends_tomorrow_one_day_before_the_cutoff():
    deadline = NOW + timedelta(hours=20)
    notice = due_notice(
        _store(subscription_status="past_due", grace_period_started_at=NOW - timedelta(days=6), grace_ends_at=deadline),
        NOW,
    )
    assert notice.kind is Kind.GRACE_ENDS_TOMORROW
    assert notice.period == deadline.date().isoformat()


def test_an_extended_grace_gets_a_new_reminder_for_the_new_date():
    old = due_notice(
        _store(subscription_status="past_due", grace_period_started_at=NOW, grace_ends_at=NOW + timedelta(hours=20)),
        NOW,
    )
    new = due_notice(
        _store(subscription_status="past_due", grace_period_started_at=NOW, grace_ends_at=NOW + timedelta(days=3, hours=20)),
        NOW + timedelta(days=3),
    )
    assert old.kind is new.kind is Kind.GRACE_ENDS_TOMORROW
    assert old.period != new.period


def test_read_only_store_gets_the_read_only_email_once_per_cutoff():
    since = NOW - timedelta(days=2)
    notice = due_notice(_store(subscription_status="trial", trial_expires_at=since), NOW)
    assert notice.kind is Kind.READ_ONLY
    assert notice.period == since.date().isoformat()


def test_archive_soon_seven_days_before_archiving():
    suspended = NOW - timedelta(days=84)
    notice = due_notice(
        _store(
            subscription_status="expired",
            access_status="suspended",
            is_active=False,
            suspended_at=suspended,
            read_only_since=suspended,
        ),
        NOW,
    )
    assert notice.kind is Kind.ARCHIVE_SOON
    assert notice.date == suspended + timedelta(days=90)


@pytest.mark.parametrize(
    "overrides",
    [
        {"access_status": "archived", "archived_at": NOW - timedelta(days=1)},
        {"access_status": "blocked", "is_active": False},
    ],
)
def test_archived_and_blocked_stores_get_no_email(overrides):
    assert _kind(**overrides) is None
