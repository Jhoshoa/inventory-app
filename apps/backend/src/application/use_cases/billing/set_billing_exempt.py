"""Marcar una tienda como exenta de cobro, o quitarle la exencion (PLAN.md §7).

Exenta reemplaza el truco de poner la fecha de cobro en 2099: la regla de acceso
la trata como al dia, la mora automatica, los correos y el archivo la ignoran.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from src.application.exceptions import NotFoundError
from src.application.use_cases.billing.activate_subscription import add_months
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.repositories.billing_audit_log_repository import IBillingAuditLogRepository
from src.domain.repositories.store_repository import IStoreRepository


@dataclass
class SetBillingExemptInput:
    store_id: UUID
    exempt: bool
    reason: str
    admin_id: UUID
    admin_email: str
    # Al quitar la exencion: desde cuando vuelve a cobrarse (por defecto en un mes).
    next_billing_date: datetime | None = None


@dataclass
class SetBillingExemptResult:
    changed: bool
    billing_exempt: bool
    next_billing_date: datetime | None


class SetBillingExemptUseCase:
    def __init__(self, store_repo: IStoreRepository, audit_repo: IBillingAuditLogRepository):
        self._store_repo = store_repo
        self._audit_repo = audit_repo

    async def execute(self, data: SetBillingExemptInput) -> SetBillingExemptResult:
        store = await self._store_repo.get_by_id(data.store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")
        if store.billing_exempt == data.exempt:
            return SetBillingExemptResult(False, store.billing_exempt, store.next_billing_date)

        next_billing_date = None
        if not data.exempt:
            next_billing_date = data.next_billing_date or add_months(datetime.now(UTC), 1)

        await self._store_repo.set_billing_exempt(
            store.id, exempt=data.exempt, reason=data.reason, next_billing_date=next_billing_date
        )
        # Una tienda que estaba en consulta por falta de pago vuelve a la normalidad.
        # El bloqueo y el archivo son decisiones aparte y no se tocan.
        if data.exempt and store.access_status == "suspended":
            await self._store_repo.update_access_status(store.id, "active")

        await self._audit_repo.save(
            BillingAuditLogEntry.create(
                store_id=store.id,
                changed_by=data.admin_id,
                changed_by_email=data.admin_email,
                reason="billing_exempt_on" if data.exempt else "billing_exempt_off",
                old_values={
                    "billing_exempt": store.billing_exempt,
                    "subscription_status": store.subscription_status,
                    "next_billing_date": store.next_billing_date.isoformat() if store.next_billing_date else None,
                },
                new_values={
                    "billing_exempt": data.exempt,
                    "subscription_status": "active",
                    "next_billing_date": next_billing_date.isoformat() if next_billing_date else None,
                },
            )
        )
        return SetBillingExemptResult(True, data.exempt, next_billing_date)
