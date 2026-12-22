"""La regla unica de acceso por suscripcion (store_access.py), con la hora fija."""

from datetime import UTC, datetime, timedelta

import pytest

from src.config.settings import settings
from src.domain.entities.store import Store
from src.domain.entities.store_access import (
    AccessLevel,
    AccessReason,
    StoreAccess,
    access_denied_message,
    evaluate_store_access,
)

NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)


def _store(**overrides) -> Store:
    store = Store.create("Tienda")
    for key, value in overrides.items():
        setattr(store, key, value)
    return store


def _access(**overrides):
    return evaluate_store_access(_store(**overrides), NOW)


def test_trial_in_progress_has_full_access():
    access = _access(subscription_status="trial", trial_expires_at=NOW + timedelta(days=3))
    assert access.level is AccessLevel.FULL
    assert access.reason is AccessReason.OK
    assert access.is_full


def test_trial_without_expiry_date_has_full_access():
    assert _access(subscription_status="trial", trial_expires_at=None).is_full


def test_trial_expired_is_read_only_even_before_the_daily_job_runs():
    # access_status sigue "active": el trabajo de las 8:00 todavia no corrio.
    access = _access(subscription_status="trial", trial_expires_at=NOW - timedelta(minutes=1))
    assert access.level is AccessLevel.READ_ONLY
    assert access.reason is AccessReason.TRIAL_EXPIRED


def test_trial_expires_exactly_at_the_limit():
    access = _access(subscription_status="trial", trial_expires_at=NOW)
    assert access.reason is AccessReason.TRIAL_EXPIRED


def test_paid_subscription_has_full_access():
    access = _access(subscription_status="active", next_billing_date=NOW + timedelta(days=10))
    assert access.is_full


def test_past_due_inside_grace_has_full_access():
    started = NOW - timedelta(days=settings.GRACE_PERIOD_DAYS - 1)
    assert _access(subscription_status="past_due", grace_period_started_at=started).is_full


def test_past_due_after_grace_is_read_only():
    started = NOW - timedelta(days=settings.GRACE_PERIOD_DAYS, minutes=1)
    access = _access(subscription_status="past_due", grace_period_started_at=started)
    assert access.level is AccessLevel.READ_ONLY
    assert access.reason is AccessReason.GRACE_EXPIRED


def test_grace_length_comes_from_settings(monkeypatch):
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 3)
    started = NOW - timedelta(days=4)
    access = _access(subscription_status="past_due", grace_period_started_at=started)
    assert access.reason is AccessReason.GRACE_EXPIRED


def test_expired_subscription_is_read_only():
    access = _access(subscription_status="expired")
    assert access.level is AccessLevel.READ_ONLY
    assert access.reason is AccessReason.SUBSCRIPTION_EXPIRED


def test_suspended_store_is_read_only():
    access = _access(access_status="suspended", is_active=False)
    assert access.level is AccessLevel.READ_ONLY
    assert access.reason is AccessReason.SUSPENDED


def test_inactive_flag_alone_is_not_trusted_as_active():
    # Desincronizacion: access_status "active" pero is_active False.
    access = _access(access_status="active", is_active=False)
    assert access.reason is AccessReason.SUSPENDED


def test_archived_store():
    access = _access(access_status="archived", is_active=False, archived_at=NOW)
    assert access.level is AccessLevel.ARCHIVED


def test_archived_at_alone_counts_as_archived():
    access = _access(archived_at=NOW - timedelta(days=1))
    assert access.level is AccessLevel.ARCHIVED


def test_blocked_store_wins_over_everything():
    access = _access(access_status="blocked", subscription_status="active", archived_at=NOW)
    assert access.level is AccessLevel.BLOCKED


def test_admin_suspension_wins_over_a_paid_subscription():
    access = _access(access_status="suspended", is_active=False, subscription_status="active")
    assert access.reason is AccessReason.SUSPENDED


def test_naive_dates_from_old_rows_are_read_as_utc():
    naive_expiry = (NOW - timedelta(hours=1)).replace(tzinfo=None)
    access = _access(subscription_status="trial", trial_expires_at=naive_expiry)
    assert access.reason is AccessReason.TRIAL_EXPIRED


def test_store_access_method_and_restricted_flag_use_the_same_rule():
    store = _store(subscription_status="trial", trial_expires_at=datetime.now(UTC) - timedelta(days=1))
    assert store.access().reason is AccessReason.TRIAL_EXPIRED
    assert store.is_access_restricted is True
    store.trial_expires_at = datetime.now(UTC) + timedelta(days=1)
    assert store.is_access_restricted is False


@pytest.mark.parametrize(
    ("reason", "fragment"),
    [
        (AccessReason.SUSPENDED, "suspendida"),
        (AccessReason.ARCHIVED, "suspendida"),
        (AccessReason.BLOCKED, "suspendida"),
        (AccessReason.TRIAL_EXPIRED, "periodo de prueba ha expirado"),
        (AccessReason.GRACE_EXPIRED, "falta de pago"),
        (AccessReason.SUBSCRIPTION_EXPIRED, "suscripcion ha expirado"),
    ],
)
def test_denied_messages_keep_the_existing_wording(reason, fragment):
    assert fragment in access_denied_message(StoreAccess(AccessLevel.READ_ONLY, reason))


def test_trial_length_comes_from_settings(monkeypatch):
    monkeypatch.setattr(settings, "TRIAL_DAYS", 10)
    expiry = Store.calculate_trial_expiry()
    assert timedelta(days=9, hours=23) < expiry - datetime.now(UTC) <= timedelta(days=10)


def test_trial_warning_window_comes_from_settings(monkeypatch):
    store = _store(subscription_status="trial", trial_expires_at=datetime.now(UTC) + timedelta(days=8, hours=1))
    monkeypatch.setattr(settings, "TRIAL_WARN_DAYS", 5)
    assert store.should_warn_trial_ending is False
    monkeypatch.setattr(settings, "TRIAL_WARN_DAYS", 10)
    assert store.should_warn_trial_ending is True
