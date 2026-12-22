"""Estado de una tienda como lo ve Plataforma (PLAN.md §6.2): una sola palabra
para filtrar y pintar, derivada de la misma regla de acceso que usa la app."""

from datetime import UTC, datetime, timedelta
from enum import StrEnum

from src.domain.entities.store import Store
from src.domain.entities.store_access import AccessLevel

DUE_SOON_DAYS = 7


class PlatformStoreState(StrEnum):
    BLOCKED = "blocked"
    ARCHIVED = "archived"
    EXEMPT = "exempt"
    READ_ONLY = "read_only"
    GRACE = "grace"
    TRIAL = "trial"
    DUE_SOON = "due_soon"
    ACTIVE = "active"


def platform_state(store: Store, now: datetime | None = None) -> PlatformStoreState:
    now = now or datetime.now(UTC)
    level = store.access(now).level
    if level is AccessLevel.BLOCKED:
        return PlatformStoreState.BLOCKED
    if level is AccessLevel.ARCHIVED:
        return PlatformStoreState.ARCHIVED
    if store.billing_exempt:
        return PlatformStoreState.EXEMPT
    if level is AccessLevel.READ_ONLY:
        return PlatformStoreState.READ_ONLY
    if store.subscription_status == "past_due":
        return PlatformStoreState.GRACE
    if store.subscription_status == "trial":
        return PlatformStoreState.TRIAL
    if store.next_billing_date is not None and store.next_billing_date - now <= timedelta(days=DUE_SOON_DAYS):
        return PlatformStoreState.DUE_SOON
    return PlatformStoreState.ACTIVE
