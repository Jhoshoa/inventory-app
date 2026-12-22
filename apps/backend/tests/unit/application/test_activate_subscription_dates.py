"""Proximo vencimiento al pagar (D-S2), con la hora fija."""

from datetime import UTC, datetime, timedelta

import pytest

from src.application.use_cases.billing.activate_subscription import add_months, billing_period_start
from src.domain.entities.store import Store

NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)


def _store(**overrides) -> Store:
    store = Store.create("Tienda")
    for key, value in overrides.items():
        setattr(store, key, value)
    return store


@pytest.mark.parametrize(
    ("start", "months", "expected"),
    [
        (datetime(2026, 1, 15, tzinfo=UTC), 1, datetime(2026, 2, 15, tzinfo=UTC)),
        (datetime(2026, 1, 31, tzinfo=UTC), 1, datetime(2026, 2, 28, tzinfo=UTC)),
        (datetime(2028, 1, 31, tzinfo=UTC), 1, datetime(2028, 2, 29, tzinfo=UTC)),
        (datetime(2026, 12, 22, tzinfo=UTC), 1, datetime(2027, 1, 22, tzinfo=UTC)),
        (datetime(2026, 3, 10, tzinfo=UTC), 12, datetime(2027, 3, 10, tzinfo=UTC)),
    ],
)
def test_add_months_keeps_the_day_or_uses_the_last_one(start, months, expected):
    assert add_months(start, months) == expected


def test_paying_inside_the_grace_keeps_the_usual_billing_date():
    due = NOW - timedelta(days=3)
    store = _store(
        subscription_status="past_due",
        next_billing_date=due,
        grace_period_started_at=due,
        grace_ends_at=due + timedelta(days=7),
    )
    assert billing_period_start(store, NOW) == due


def test_paying_early_extends_from_the_current_billing_date():
    due = NOW + timedelta(days=5)
    store = _store(subscription_status="active", next_billing_date=due)
    assert billing_period_start(store, NOW) == due


def test_paying_in_read_only_starts_the_month_on_the_payment_day():
    due = NOW - timedelta(days=20)
    store = _store(
        subscription_status="past_due",
        next_billing_date=due,
        grace_period_started_at=due,
        grace_ends_at=due + timedelta(days=7),
    )
    assert billing_period_start(store, NOW) == NOW


def test_paying_after_the_trial_starts_on_the_payment_day():
    store = _store(subscription_status="trial", trial_expires_at=NOW - timedelta(days=2))
    assert billing_period_start(store, NOW) == NOW


def test_paying_during_the_trial_keeps_the_remaining_trial_days():
    trial_end = NOW + timedelta(days=4)
    store = _store(subscription_status="trial", trial_expires_at=trial_end)
    assert billing_period_start(store, NOW) == trial_end


def test_paying_an_archived_store_starts_on_the_payment_day():
    store = _store(
        subscription_status="expired",
        access_status="archived",
        archived_at=NOW - timedelta(days=1),
        next_billing_date=NOW - timedelta(days=120),
    )
    assert billing_period_start(store, NOW) == NOW
