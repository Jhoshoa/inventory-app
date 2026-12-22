from uuid import UUID

from fastapi import APIRouter, Depends, Query

from src.application.dto.billing_dto import (
    BillingHistoryResponse,
    BillingStatusResponse,
    CheckoutResponse,
    ExtendGraceRequest,
    ExtendGraceResponse,
    RecordPaymentRequest,
    RecordPaymentResponse,
    UpdateBillingRequest,
)
from src.application.use_cases.billing.activate_subscription import (
    ActivateSubscriptionInput,
    ActivateSubscriptionUseCase,
)
from src.application.use_cases.billing.billing_notices import BillingNotifier
from src.application.use_cases.billing.extend_grace import ExtendGraceInput, ExtendGraceUseCase
from src.application.use_cases.billing.admin_update_billing import (
    AdminUpdateBillingInput,
    AdminUpdateBillingUseCase,
)
from src.application.use_cases.billing.list_billing_history import (
    ListBillingHistoryInput,
    ListBillingHistoryUseCase,
)
from src.application.use_cases.billing.request_manual_payment import (
    RequestManualPaymentInput,
    RequestManualPaymentUseCase,
)
from src.application.use_cases.trials.trial_status import BillingStatusUseCase
from src.infrastructure.database.repositories.billing_audit_log_repository import (
    BillingAuditLogRepository,
)
from src.infrastructure.database.repositories.billing_payment_repository import (
    BillingPaymentRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.sync_repository import SyncRepository
from src.presentation.dependencies import (
    get_billing_audit_log_repo,
    get_billing_notifier,
    get_billing_payment_repo,
    get_store_repo,
    get_sync_repo,
    require_owner,
    require_platform_admin,
)
from src.presentation.subscription_policy import allow_in_archived

router = APIRouter(prefix="/billing", tags=["billing"])


@router.get("/status", response_model=BillingStatusResponse)
@allow_in_archived
async def billing_status(
    user=Depends(require_owner),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    uc = BillingStatusUseCase(store_repo)
    return await uc.execute(user.store_id)


@router.post("/checkout", response_model=CheckoutResponse)
@allow_in_archived
async def request_checkout(
    user=Depends(require_owner),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
):
    uc = RequestManualPaymentUseCase(store_repo, audit_repo)
    return await uc.execute(
        RequestManualPaymentInput(
            store_id=user.store_id,
            requested_by=user.id,
            requested_by_email=user.email,
        )
    )


@router.get("/history", response_model=BillingHistoryResponse)
@allow_in_archived
async def billing_history(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user=Depends(require_owner),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
):
    uc = ListBillingHistoryUseCase(audit_repo)
    items = await uc.execute(
        ListBillingHistoryInput(store_id=user.store_id, limit=limit, offset=offset)
    )
    return BillingHistoryResponse(items=items)


# El administrador de la plataforma opera aunque su propia tienda no este al dia.
@router.patch("/admin/stores/{store_id}/billing")
@allow_in_archived
async def update_billing(
    store_id: UUID,
    dto: UpdateBillingRequest,
    user=Depends(require_platform_admin),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
):
    uc = AdminUpdateBillingUseCase(store_repo, audit_repo)
    await uc.execute(
        AdminUpdateBillingInput(
            store_id=store_id,
            admin_id=user.id,
            admin_email=user.email,
            reason=dto.reason,
            subscription_status=dto.subscription_status,
            next_billing_date=dto.next_billing_date,
            billing_email=dto.billing_email,
            billing_nit=dto.billing_nit,
            billing_razon_social=dto.billing_razon_social,
        )
    )
    return {"ok": True}


@router.post("/admin/stores/{store_id}/grace", response_model=ExtendGraceResponse)
@allow_in_archived
async def extend_grace(
    store_id: UUID,
    dto: ExtendGraceRequest,
    user=Depends(require_platform_admin),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
):
    """Mas dias de gracia para una tienda, con motivo (queda auditado)."""
    result = await ExtendGraceUseCase(store_repo, audit_repo).execute(
        ExtendGraceInput(
            store_id=store_id,
            days=dto.days,
            reason=dto.reason,
            admin_id=user.id,
            admin_email=user.email,
        )
    )
    return ExtendGraceResponse(grace_ends_at=result.grace_ends_at)


@router.post("/admin/stores/{store_id}/payments", response_model=RecordPaymentResponse)
@allow_in_archived
async def record_payment(
    store_id: UUID,
    dto: RecordPaymentRequest,
    user=Depends(require_platform_admin),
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
            recorded_by=user.id,
            recorded_by_email=user.email,
        )
    )
    return RecordPaymentResponse(
        already_applied=result.already_applied,
        next_billing_date=result.next_billing_date,
        held_sales_applied=result.held_sales_applied,
    )
