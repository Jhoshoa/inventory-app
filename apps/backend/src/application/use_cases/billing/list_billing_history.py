"""Historial de cobro que ve el dueno de la tienda (PLAN.md §7).

El registro interno (billing_audit_log) guarda el motivo libre que escribe el
personal y su correo. Al dueno solo le llega el TIPO de evento, quien lo hizo
(su tienda, el equipo o el sistema) y fechas: nunca el motivo ni correos.
"""

from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from src.domain.entities.billing_audit_log import SYSTEM_ACTOR_EMAIL, BillingAuditLogEntry
from src.domain.repositories.billing_audit_log_repository import (
    IBillingAuditLogRepository,
)


class HistoryKind(StrEnum):
    PAYMENT_REQUESTED = "payment_requested"
    PAYMENT_RECORDED = "payment_recorded"
    PAYMENT_VOIDED = "payment_voided"
    PAYMENT_OVERDUE = "payment_overdue"
    GRACE_EXTENDED = "grace_extended"
    GRACE_ENDED = "grace_ended"
    TRIAL_ENDED = "trial_ended"
    ARCHIVED = "archived"
    EXEMPT_ON = "exempt_on"
    EXEMPT_OFF = "exempt_off"
    BLOCKED = "blocked"
    UNBLOCKED = "unblocked"
    PLAN_UPDATED = "plan_updated"
    FEATURES_UPDATED = "features_updated"
    DUE_DATE_CHANGED = "due_date_changed"


class HistoryActor(StrEnum):
    STORE = "store"
    TEAM = "team"
    SYSTEM = "system"


# Motivos fijos que escribe el codigo. Cualquier otro texto es un motivo libre
# del personal: se clasifica por lo que cambio y el texto no sale.
_KNOWN_REASONS: dict[str, HistoryKind] = {
    "payment_requested": HistoryKind.PAYMENT_REQUESTED,
    "payment_confirmed": HistoryKind.PAYMENT_RECORDED,
    "payment_registered": HistoryKind.PAYMENT_RECORDED,
    "payment_voided": HistoryKind.PAYMENT_VOIDED,
    "payment_overdue": HistoryKind.PAYMENT_OVERDUE,
    "grace_period_expired": HistoryKind.GRACE_ENDED,
    "trial_expired": HistoryKind.TRIAL_ENDED,
    "suspended_store_archived": HistoryKind.ARCHIVED,
    "billing_exempt_on": HistoryKind.EXEMPT_ON,
    "billing_exempt_off": HistoryKind.EXEMPT_OFF,
    "store_blocked": HistoryKind.BLOCKED,
    "store_unblocked": HistoryKind.UNBLOCKED,
    "feature_changed": HistoryKind.FEATURES_UPDATED,
    "due_date_corrected": HistoryKind.DUE_DATE_CHANGED,
}

_DETAIL_KEYS = ("months", "next_billing_date", "grace_ends_at", "trial_expires_at")


@dataclass
class OwnerHistoryItem:
    id: UUID
    kind: str
    actor: str
    created_at: datetime | None
    details: dict = field(default_factory=dict)


def classify(entry: BillingAuditLogEntry) -> HistoryKind:
    known = _KNOWN_REASONS.get(entry.reason)
    if known is not None:
        return known
    if "grace_ends_at" in (entry.new_values or {}):
        return HistoryKind.GRACE_EXTENDED
    return HistoryKind.PLAN_UPDATED


def to_owner_item(entry: BillingAuditLogEntry) -> OwnerHistoryItem:
    kind = classify(entry)
    if kind is HistoryKind.PAYMENT_REQUESTED:
        actor = HistoryActor.STORE
    elif entry.changed_by is None or entry.changed_by_email == SYSTEM_ACTOR_EMAIL:
        actor = HistoryActor.SYSTEM
    else:
        actor = HistoryActor.TEAM
    values = entry.new_values or {}
    details = {key: values[key] for key in _DETAIL_KEYS if values.get(key) is not None}
    return OwnerHistoryItem(
        id=entry.id, kind=kind.value, actor=actor.value, created_at=entry.created_at, details=details
    )


@dataclass
class ListBillingHistoryInput:
    store_id: UUID
    limit: int = 20
    offset: int = 0


class ListBillingHistoryUseCase:
    def __init__(self, audit_repo: IBillingAuditLogRepository):
        self._audit_repo = audit_repo

    async def execute(self, data: ListBillingHistoryInput) -> list[OwnerHistoryItem]:
        entries = await self._audit_repo.list_by_store(data.store_id, limit=data.limit, offset=data.offset)
        return [to_owner_item(entry) for entry in entries]
