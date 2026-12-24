from fastapi import APIRouter, Depends, Query

from src.domain.entities.store_permissions import StorePermission
from src.application.dto.billing_dto import (
    BillingHistoryResponse,
    BillingStatusResponse,
    CheckoutResponse,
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
from src.infrastructure.database.repositories.branch_repository import BranchRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.promotion_repository import PromotionRepository
from src.infrastructure.database.repositories.billing_audit_log_repository import (
    BillingAuditLogRepository,
)
from src.application.ports.email_sender import IEmailSender
from src.infrastructure.database.repositories.payment_request_repository import PaymentRequestRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.presentation.dependencies import (
    get_billing_charge_repo,
    get_addon_repo,
    get_billing_audit_log_repo,
    get_branch_repo,
    get_plan_repo,
    get_promotion_repo,
    get_email_sender,
    get_payment_request_repo,
    get_user_repo,
    get_store_repo,
    require_permission,
)
from src.presentation.subscription_policy import allow_in_archived

router = APIRouter(prefix="/billing", tags=["billing"])


@router.get("/status", response_model=BillingStatusResponse)
@allow_in_archived
async def billing_status(
    user=Depends(require_permission(StorePermission.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    branch_repo: BranchRepository = Depends(get_branch_repo),
    charge_repo=Depends(get_billing_charge_repo),
    addon_repo=Depends(get_addon_repo),
):
    uc = BillingStatusUseCase(store_repo, plan_repo, promo_repo, branch_repo, charge_repo, addon_repo)
    return await uc.execute(user.store_id)


@router.post("/checkout", response_model=CheckoutResponse)
@allow_in_archived
async def request_checkout(
    user=Depends(require_permission(StorePermission.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    request_repo: PaymentRequestRepository = Depends(get_payment_request_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    email_sender: IEmailSender = Depends(get_email_sender),
):
    uc = RequestManualPaymentUseCase(store_repo, audit_repo, request_repo, user_repo, email_sender)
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
    user=Depends(require_permission(StorePermission.BILLING_MANAGE)),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
):
    uc = ListBillingHistoryUseCase(audit_repo)
    items = await uc.execute(
        ListBillingHistoryInput(store_id=user.store_id, limit=limit, offset=offset)
    )
    return BillingHistoryResponse(items=items)
