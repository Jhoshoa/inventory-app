"""Foto del estado de cobro de una tienda, para poder deshacer un pago."""

from datetime import datetime

from src.domain.entities.store import Store

_DATES = (
    "next_billing_date",
    "grace_period_started_at",
    "grace_ends_at",
    "read_only_since",
    "suspended_at",
    "archived_at",
)


def snapshot_billing_state(store: Store) -> dict:
    state: dict = {
        "subscription_status": store.subscription_status,
        "access_status": store.access_status,
        "is_active": store.is_active,
    }
    for key in _DATES:
        value = getattr(store, key)
        state[key] = value.isoformat() if value else None
    return state


def parse_billing_state(state: dict) -> dict:
    """La foto con las fechas otra vez como datetime (para guardarla)."""
    parsed = {
        "subscription_status": state["subscription_status"],
        "access_status": state["access_status"],
        "is_active": bool(state.get("is_active", state["access_status"] == "active")),
    }
    for key in _DATES:
        value = state.get(key)
        parsed[key] = datetime.fromisoformat(value) if value else None
    return parsed
