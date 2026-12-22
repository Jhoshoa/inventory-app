"""La regla unica de acceso por suscripcion (store_access.py), con la hora fija."""

from datetime import UTC, datetime, timedelta

import pytest

from src.config.settings import settings
from src.domain.entities.store import Store
from src.domain.entities.store_access import (
    AccessLevel,
    AccessReason,
    OfflineCutoff,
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


# --- Corte de las ventas sin conexion (PLAN.md §7) ---------------------------


def test_full_access_has_no_cutoff():
    assert _access(subscription_status="active").since is None


def test_trial_cutoff_is_when_the_trial_ended_not_when_the_job_ran():
    ended = NOW - timedelta(hours=5)
    assert _access(subscription_status="trial", trial_expires_at=ended).since == ended


def test_grace_cutoff_is_when_grace_ended(monkeypatch):
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 7)
    started = NOW - timedelta(days=9)
    access = _access(subscription_status="past_due", grace_period_started_at=started)
    assert access.since == started + timedelta(days=7)


def test_suspended_store_uses_the_recorded_cutoff_first():
    recorded = NOW - timedelta(days=3)
    access = _access(
        access_status="suspended",
        is_active=False,
        read_only_since=recorded,
        suspended_at=NOW - timedelta(days=2),
    )
    assert access.since == recorded


def test_suspended_store_without_recorded_cutoff_falls_back_to_suspended_at():
    suspended = (NOW - timedelta(days=2)).replace(tzinfo=None)
    access = _access(access_status="suspended", is_active=False, suspended_at=suspended)
    assert access.since == suspended.replace(tzinfo=UTC)


def test_cutoff_does_not_change_access_equality():
    with_since = StoreAccess(AccessLevel.READ_ONLY, AccessReason.TRIAL_EXPIRED, NOW)
    assert with_since == StoreAccess(AccessLevel.READ_ONLY, AccessReason.TRIAL_EXPIRED)


@pytest.mark.parametrize(
    ("made_at", "now", "accepted"),
    [
        (NOW - timedelta(hours=1), NOW + timedelta(days=1), True),  # antes del corte
        (NOW + timedelta(minutes=15), NOW + timedelta(days=1), True),  # tolerancia de reloj
        (NOW + timedelta(minutes=16), NOW + timedelta(days=1), False),  # despues del corte
        (NOW - timedelta(hours=1), NOW + timedelta(days=7), True),  # ultimo dia de la ventana
        (NOW - timedelta(hours=1), NOW + timedelta(days=7, seconds=1), False),  # ventana cerrada
        ((NOW - timedelta(hours=1)).replace(tzinfo=None), NOW, True),  # fecha sin zona = UTC
    ],
)
def test_offline_cutoff(made_at, now, accepted):
    assert OfflineCutoff(since=NOW, now=now).accepts(made_at) is accepted


def test_offline_cutoff_without_a_known_cutoff_holds_everything():
    assert OfflineCutoff(since=None, now=NOW).accepts(NOW - timedelta(days=30)) is False


def test_stored_grace_end_wins_over_the_configured_days():
    # El admin extendio la gracia: aunque empezo hace 30 dias, sigue completa.
    access = _access(
        subscription_status="past_due",
        grace_period_started_at=NOW - timedelta(days=30),
        grace_ends_at=NOW + timedelta(hours=1),
    )
    assert access.is_full


def test_stored_grace_end_in_the_past_is_read_only_from_that_moment():
    grace_end = NOW - timedelta(hours=1)
    access = _access(
        subscription_status="past_due",
        grace_period_started_at=NOW - timedelta(days=2),
        grace_ends_at=grace_end,
    )
    assert access.level is AccessLevel.READ_ONLY
    assert access.reason is AccessReason.GRACE_EXPIRED
    assert access.since == grace_end


def test_grace_end_is_ignored_once_the_subscription_is_paid():
    access = _access(
        subscription_status="active",
        next_billing_date=NOW + timedelta(days=20),
        grace_ends_at=NOW - timedelta(days=5),
    )
    assert access.is_full
