"""Escribe en platform_audit_log lo que hace el personal (PLAN.md §6.8, §9).

Cada accion de plataforma deja una fila con antes/despues, motivo, IP y equipo,
en la misma transaccion que el cambio: si el cambio falla, no queda la fila, y
si la fila no se puede escribir, el cambio no se guarda.
"""

from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum
from uuid import UUID

from src.application.use_cases.platform.get_platform_actor import PlatformActor
from src.domain.entities.platform_audit_entry import PlatformAuditEntry
from src.domain.entities.store import Store
from src.domain.repositories.platform_audit_log_repository import IPlatformAuditLogRepository


class PlatformAction(StrEnum):
    BILLING_UPDATED = "billing.updated"
    GRACE_EXTENDED = "grace.extended"
    PAYMENT_RECORDED = "payment.recorded"
    PAYMENT_VOIDED = "payment.voided"
    EXEMPT_CHANGED = "store.exempt_changed"
    PAYMENT_REQUEST_DISMISSED = "payment_request.dismissed"
    STORE_BLOCKED = "store.blocked"
    STORE_UNBLOCKED = "store.unblocked"
    PLAN_UPDATED = "plan.updated"
    PLAN_CREATED = "plan.created"
    PLAN_RETIRED = "plan.retired"
    PROMOTION_CREATED = "promotion.created"
    PROMOTION_ENDED = "promotion.ended"
    STORE_PLAN_CHANGED = "store.plan_changed"
    CHARGE_CREATED = "charge.created"
    CHARGE_VOIDED = "charge.voided"
    ADDON_PRICE_CHANGED = "addon.price_changed"
    STORE_CREATED = "store.created"
    STORE_REQUEST_DECIDED = "store_request.decided"
    FEATURE_CHANGED = "store.feature_changed"
    ACCESS_LINK_SENT = "store.access_link_sent"
    DUE_DATE_CHANGED = "store.due_date_changed"
    TEAM_MEMBER_ADDED = "team.member_added"
    TEAM_ROLE_CHANGED = "team.role_changed"
    TEAM_MEMBER_REMOVED = "team.member_removed"
    ACCOUNT_DELETION_EXPORTED = "account_deletion.exported"
    ACCOUNT_DELETION_REJECTED = "account_deletion.rejected"
    ACCOUNT_DELETION_EXECUTED = "account_deletion.executed"
    PHOTO_PROVIDER_CHANGED = "store.photo_provider_changed"


def _json(value):
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, Decimal | UUID):
        return str(value)
    if isinstance(value, dict):
        return {k: _json(v) for k, v in value.items()}
    return value


def billing_snapshot(store: Store | None) -> dict | None:
    """Lo que importa del cobro de una tienda para comparar antes/despues."""
    if store is None:
        return None
    return _json(
        {
            "subscription_status": store.subscription_status,
            "access_status": store.access_status,
            "next_billing_date": store.next_billing_date,
            "grace_ends_at": store.grace_ends_at,
            "billing_exempt": getattr(store, "billing_exempt", False),
            "plan_code": getattr(store, "plan_code", None),
            "custom_price": getattr(store, "custom_price", None),
            "billing_email": store.billing_email,
            "billing_nit": store.billing_nit,
            "billing_razon_social": store.billing_razon_social,
        }
    )


def changed_only(before: dict | None, after: dict | None) -> tuple[dict | None, dict | None]:
    """Deja solo las claves que cambiaron, para que el registro se lea facil."""
    if before is None or after is None:
        return before, after
    keys = [k for k in after if before.get(k) != after.get(k)]
    return {k: before.get(k) for k in keys}, {k: after[k] for k in keys}


class PlatformAuditor:
    def __init__(self, repo: IPlatformAuditLogRepository):
        self._repo = repo

    async def record(
        self,
        actor: PlatformActor,
        action: PlatformAction,
        *,
        store_id: UUID | None = None,
        before: dict | None = None,
        after: dict | None = None,
        reason: str | None = None,
    ) -> PlatformAuditEntry:
        entry = PlatformAuditEntry(
            actor_id=actor.id,
            actor_email=actor.email,
            action=action.value,
            store_id=store_id,
            before=_json(before),
            after=_json(after),
            reason=reason,
            ip=actor.ip,
            user_agent=actor.user_agent,
        )
        await self._repo.add(entry)
        return entry
