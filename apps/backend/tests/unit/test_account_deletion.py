"""Fase B2: reglas del borrado de cuenta que no necesitan base."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import UUID

from src.domain.entities.account_deletion import WAIT_DAYS, AccountDeletionRequest, anonymous_email, mask_email
from src.domain.entities.store import Store
from src.domain.entities.store_access import AccessLevel, AccessReason, evaluate_store_access
from src.infrastructure.database.account_purge import CHILDREN, KEPT, PURGED, email_columns, store_scoped_tables


def test_every_table_with_a_store_is_purged_or_kept_on_purpose():
    """Una tabla nueva con `store_id` obliga a decidir qué pasa con ella al borrar una cuenta."""
    scoped = {t.name for t in store_scoped_tables()}
    assert PURGED.isdisjoint(KEPT)
    assert scoped - PURGED - KEPT == set(), "Agrega la tabla a PURGED o KEPT en account_purge.py"
    assert (PURGED | KEPT) - scoped == set(), "Hay nombres en PURGED/KEPT que no son tablas con store_id"
    assert set(CHILDREN) & scoped == set()


def test_the_email_is_masked_where_it_is_kept():
    columns = {(t.name, c) for t, c in email_columns()}
    assert {("payment_requests", "requested_by_email"), ("store_requests", "user_email"),
            ("billing_payments", "recorded_by_email"), ("user_invitations", "email")} <= columns
    assert ("users", "email") not in columns  # ese se reemplaza por uno anónimo


def test_children_come_before_their_tables():
    order = [t.name for t in store_scoped_tables()]
    assert order.index("sales") < order.index("branches")
    assert order.index("batch_consumptions") < order.index("product_batches") < order.index("products")
    assert order.index("membership_branches") < order.index("memberships")


def _store(**fields) -> Store:
    return replace(Store(id=UUID(int=1), name="Tienda"), subscription_status="active", **fields)


def test_asking_to_delete_freezes_the_store_even_if_it_does_not_pay():
    now = datetime.now(UTC)
    for exempt in (False, True):
        access = evaluate_store_access(_store(deletion_requested_at=now, billing_exempt=exempt), now)
        assert (access.level, access.reason) == (AccessLevel.READ_ONLY, AccessReason.DELETION_REQUESTED)


def test_a_deleted_store_is_blocked():
    access = evaluate_store_access(_store(deleted_at=datetime.now(UTC), access_status="archived"))
    assert (access.level, access.reason) == (AccessLevel.BLOCKED, AccessReason.DELETED)


def test_thirty_days_to_change_your_mind():
    asked = datetime(2026, 12, 28, 15, tzinfo=UTC)
    request = AccountDeletionRequest.create(
        user_id=UUID(int=2), user_email="a@b.dev", source="web", reason=None, store_ids=[UUID(int=3)], now=asked
    )
    assert request.scheduled_for == asked + timedelta(days=WAIT_DAYS)
    assert not request.is_due(asked + timedelta(days=29, hours=23))
    assert request.is_due(asked + timedelta(days=30))
    assert request.store_ids == [str(UUID(int=3))]


def test_what_is_left_of_the_email():
    assert mask_email("josoe@gmail.com") == "j***@gmail.com"
    assert mask_email("") == "***"
    assert anonymous_email(UUID(int=5)).endswith("@deleted.invalid")
