"""Panel de plataforma (docs/plataforma/PLAN.md §10).

Todas las rutas usan require_platform_permission: autentican a la persona y su
rol de plataforma, sin mirar el plan de su propia tienda.
"""

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from src.application.dto.billing_dto import (
    ExtendGraceRequest,
    ExtendGraceResponse,
    RecordPaymentRequest,
    RecordPaymentResponse,
    UpdateBillingRequest,
)
from src.application.exceptions import ForbiddenError
from src.application.use_cases.billing.activate_subscription import (
    ActivateSubscriptionInput,
    ActivateSubscriptionUseCase,
)
from src.application.use_cases.billing.admin_update_billing import (
    AdminUpdateBillingInput,
    AdminUpdateBillingUseCase,
)
from src.application.use_cases.billing.billing_notices import BillingNotifier
from src.application.use_cases.billing.extend_grace import ExtendGraceInput, ExtendGraceUseCase
from src.application.use_cases.platform.get_platform_actor import PlatformActor
from src.domain.entities.platform_access import SUPPORT_MAX_GRACE_DAYS, PlatformPermission
from src.infrastructure.database.repositories.billing_audit_log_repository import BillingAuditLogRepository
from src.infrastructure.database.repositories.billing_payment_repository import BillingPaymentRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.sync_repository import SyncRepository
from src.presentation.dependencies import (
    get_billing_audit_log_repo,
    get_billing_notifier,
    get_billing_payment_repo,
    get_platform_actor,
    get_store_repo,
    get_sync_repo,
    require_platform_permission,
)

P = PlatformPermission
router = APIRouter(prefix="/platform", tags=["platform"])


class PlatformMeResponse(BaseModel):
    id: UUID
    email: str
    full_name: str | None = None
    role: str
    permissions: list[str]


@router.get("/me", response_model=PlatformMeResponse)
async def platform_me(actor: PlatformActor = Depends(get_platform_actor)):
    return PlatformMeResponse(
        id=actor.id,
        email=actor.email,
        full_name=actor.full_name,
        role=actor.role,
        permissions=sorted(p.value for p in actor.permissions),
    )


@router.patch("/stores/{store_id}/billing")
async def update_billing(
    store_id: UUID,
    dto: UpdateBillingRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
):
    await AdminUpdateBillingUseCase(store_repo, audit_repo).execute(
        AdminUpdateBillingInput(
            store_id=store_id,
            admin_id=actor.id,
            admin_email=actor.email,
            reason=dto.reason,
            subscription_status=dto.subscription_status,
            next_billing_date=dto.next_billing_date,
            billing_email=dto.billing_email,
            billing_nit=dto.billing_nit,
            billing_razon_social=dto.billing_razon_social,
        )
    )
    return {"ok": True}


@router.post("/stores/{store_id}/grace", response_model=ExtendGraceResponse)
async def extend_grace(
    store_id: UUID,
    dto: ExtendGraceRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.GRACE_EXTEND, P.GRACE_EXTEND_SHORT)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
):
    """Mas dias de gracia para una tienda, con motivo (queda auditado)."""
    if dto.days > SUPPORT_MAX_GRACE_DAYS and not actor.can(P.GRACE_EXTEND):
        raise ForbiddenError(f"Tu rol permite extender hasta {SUPPORT_MAX_GRACE_DAYS} dias")
    result = await ExtendGraceUseCase(store_repo, audit_repo).execute(
        ExtendGraceInput(
            store_id=store_id,
            days=dto.days,
            reason=dto.reason,
            admin_id=actor.id,
            admin_email=actor.email,
        )
    )
    return ExtendGraceResponse(grace_ends_at=result.grace_ends_at)


@router.post("/stores/{store_id}/payments", response_model=RecordPaymentResponse)
async def record_payment(
    store_id: UUID,
    dto: RecordPaymentRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.PAYMENTS_RECORD)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    payment_repo: BillingPaymentRepository = Depends(get_billing_payment_repo),
    sync_repo: SyncRepository = Depends(get_sync_repo),
    notifier: BillingNotifier = Depends(get_billing_notifier),
):
    """Registra un pago confirmado y reactiva la tienda. Repetirlo con la misma
    referencia no cambia nada (already_applied=true)."""
    result = await ActivateSubscriptionUseCase(store_repo, audit_repo, payment_repo, sync_repo, notifier).execute(
        ActivateSubscriptionInput(
            store_id=store_id,
            reference=dto.reference,
            amount=dto.amount,
            currency=dto.currency,
            months=dto.months,
            paid_at=dto.paid_at,
            recorded_by=actor.id,
            recorded_by_email=actor.email,
        )
    )
    return RecordPaymentResponse(
        already_applied=result.already_applied,
        next_billing_date=result.next_billing_date,
        held_sales_applied=result.held_sales_applied,
    )
