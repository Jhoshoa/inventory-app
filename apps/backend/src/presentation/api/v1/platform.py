"""Panel de plataforma (docs/plataforma/PLAN.md §10).

Todas las rutas usan require_platform_permission: autentican a la persona y su
rol de plataforma, sin mirar el plan de su propia tienda.
"""

from uuid import UUID

from datetime import datetime
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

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
from src.application.use_cases.billing.void_payment import VoidPaymentInput, VoidPaymentUseCase
from src.application.use_cases.billing.set_billing_exempt import (
    SetBillingExemptInput,
    SetBillingExemptUseCase,
)
from src.application.use_cases.platform.audit import (
    PlatformAction,
    PlatformAuditor,
    billing_snapshot,
    changed_only,
)
from src.application.use_cases.platform.get_platform_actor import PlatformActor
from src.application.use_cases.platform.stores import (
    GetPlatformStoreUseCase,
    ListPlatformStoresUseCase,
    PlatformOverviewUseCase,
    PreviewPaymentUseCase,
    SetStoreBlockedUseCase,
    StoreSummary,
)
from src.application.use_cases.platform.payment_requests import (
    DismissPaymentRequestUseCase,
    ListPaymentRequestsUseCase,
)
from src.domain.entities.platform_access import SUPPORT_MAX_GRACE_DAYS, PlatformPermission
from src.infrastructure.database.repositories.billing_audit_log_repository import BillingAuditLogRepository
from src.infrastructure.database.repositories.billing_payment_repository import BillingPaymentRepository
from src.infrastructure.database.queries.platform_queries import PlatformQueries
from src.infrastructure.database.repositories.payment_request_repository import PaymentRequestRepository
from src.infrastructure.database.repositories.platform_audit_log_repository import PlatformAuditLogRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.sync_repository import SyncRepository
from src.presentation.dependencies import (
    get_billing_audit_log_repo,
    get_billing_notifier,
    get_billing_payment_repo,
    get_platform_actor,
    get_payment_request_repo,
    get_platform_queries,
    get_platform_audit_log_repo,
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
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    before = billing_snapshot(await store_repo.get_by_id(store_id))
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
    old, new = changed_only(before, billing_snapshot(await store_repo.get_by_id(store_id)))
    await PlatformAuditor(platform_log).record(
        actor, PlatformAction.BILLING_UPDATED, store_id=store_id, before=old, after=new, reason=dto.reason
    )
    return {"ok": True}


@router.post("/stores/{store_id}/grace", response_model=ExtendGraceResponse)
async def extend_grace(
    store_id: UUID,
    dto: ExtendGraceRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.GRACE_EXTEND, P.GRACE_EXTEND_SHORT)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """Mas dias de gracia para una tienda, con motivo (queda auditado)."""
    if dto.days > SUPPORT_MAX_GRACE_DAYS and not actor.can(P.GRACE_EXTEND):
        raise ForbiddenError(f"Tu rol permite extender hasta {SUPPORT_MAX_GRACE_DAYS} dias")
    before = billing_snapshot(await store_repo.get_by_id(store_id))
    result = await ExtendGraceUseCase(store_repo, audit_repo).execute(
        ExtendGraceInput(
            store_id=store_id,
            days=dto.days,
            reason=dto.reason,
            admin_id=actor.id,
            admin_email=actor.email,
        )
    )
    old, new = changed_only(before, billing_snapshot(await store_repo.get_by_id(store_id)))
    await PlatformAuditor(platform_log).record(
        actor,
        PlatformAction.GRACE_EXTENDED,
        store_id=store_id,
        before=old,
        after={**(new or {}), "days": dto.days},
        reason=dto.reason,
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
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    request_repo: PaymentRequestRepository = Depends(get_payment_request_repo),
):
    """Registra un pago confirmado y reactiva la tienda. Repetirlo con la misma
    referencia no cambia nada (already_applied=true)."""
    before = billing_snapshot(await store_repo.get_by_id(store_id))
    result = await ActivateSubscriptionUseCase(
        store_repo, audit_repo, payment_repo, sync_repo, notifier, request_repo
    ).execute(
        ActivateSubscriptionInput(
            store_id=store_id,
            reference=dto.reference,
            amount=dto.amount,
            currency=dto.currency,
            months=dto.months,
            paid_at=dto.paid_at,
            recorded_by=actor.id,
            recorded_by_email=actor.email,
            method=dto.method,
            internal_note=dto.internal_note,
        )
    )
    if not result.already_applied:
        old, new = changed_only(before, billing_snapshot(await store_repo.get_by_id(store_id)))
        await PlatformAuditor(platform_log).record(
            actor,
            PlatformAction.PAYMENT_RECORDED,
            store_id=store_id,
            before=old,
            after={
                **(new or {}),
                "reference": dto.reference,
                "amount": dto.amount,
                "currency": dto.currency,
                "months": dto.months,
                "method": dto.method,
            },
            reason=dto.internal_note,
        )
    return RecordPaymentResponse(
        already_applied=result.already_applied,
        next_billing_date=result.next_billing_date,
        held_sales_applied=result.held_sales_applied,
    )


class UpdateStorePlanRequest(BaseModel):
    """Plan de cobro de una tienda. Por ahora solo la exencion; plan y precio
    especial llegan en la Fase A2."""

    billing_exempt: bool
    reason: str = Field(min_length=3, max_length=500)
    # Al quitar la exencion: proxima fecha de cobro (por defecto en un mes).
    next_billing_date: datetime | None = None


class UpdateStorePlanResponse(BaseModel):
    changed: bool
    billing_exempt: bool
    next_billing_date: datetime | None = None


@router.patch("/stores/{store_id}/plan", response_model=UpdateStorePlanResponse)
async def update_store_plan(
    store_id: UUID,
    dto: UpdateStorePlanRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    before = billing_snapshot(await store_repo.get_by_id(store_id))
    result = await SetBillingExemptUseCase(store_repo, audit_repo).execute(
        SetBillingExemptInput(
            store_id=store_id,
            exempt=dto.billing_exempt,
            reason=dto.reason,
            admin_id=actor.id,
            admin_email=actor.email,
            next_billing_date=dto.next_billing_date,
        )
    )
    if result.changed:
        old, new = changed_only(before, billing_snapshot(await store_repo.get_by_id(store_id)))
        await PlatformAuditor(platform_log).record(
            actor, PlatformAction.EXEMPT_CHANGED, store_id=store_id, before=old, after=new, reason=dto.reason
        )
    return UpdateStorePlanResponse(
        changed=result.changed,
        billing_exempt=result.billing_exempt,
        next_billing_date=result.next_billing_date,
    )


class VoidPaymentRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class VoidPaymentResponse(BaseModel):
    store_id: UUID
    reference: str
    next_billing_date: datetime | None = None
    subscription_status: str


@router.post("/payments/{payment_id}/void", response_model=VoidPaymentResponse)
async def void_payment(
    payment_id: UUID,
    dto: VoidPaymentRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.PAYMENTS_VOID)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    payment_repo: BillingPaymentRepository = Depends(get_billing_payment_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """Anula el ultimo pago de una tienda y la deja como estaba antes de ese pago."""
    payment = await payment_repo.get_by_id(payment_id)
    before = billing_snapshot(await store_repo.get_by_id(payment.store_id)) if payment else None
    result = await VoidPaymentUseCase(store_repo, audit_repo, payment_repo).execute(
        VoidPaymentInput(payment_id=payment_id, reason=dto.reason, admin_id=actor.id, admin_email=actor.email)
    )
    old, new = changed_only(before, billing_snapshot(await store_repo.get_by_id(result.store_id)))
    await PlatformAuditor(platform_log).record(
        actor,
        PlatformAction.PAYMENT_VOIDED,
        store_id=result.store_id,
        before=old,
        after={**(new or {}), "reference": result.reference, "payment_id": payment_id},
        reason=dto.reason,
    )
    return VoidPaymentResponse(
        store_id=result.store_id,
        reference=result.reference,
        next_billing_date=result.restored_next_billing_date,
        subscription_status=result.restored_subscription_status,
    )


class PaymentRequestResponse(BaseModel):
    id: UUID
    store_id: UUID
    store_name: str
    requested_by_email: str
    requested_at: datetime
    status: str
    subscription_status: str
    access_level: str
    next_billing_date: datetime | None = None
    suggested_monthly_amount: Decimal | None = None
    note: str | None = None


class PaymentRequestListResponse(BaseModel):
    items: list[PaymentRequestResponse]


@router.get("/payment-requests", response_model=PaymentRequestListResponse)
async def list_payment_requests(
    status: Literal["open", "paid", "dismissed"] = "open",
    limit: int = Query(default=100, ge=1, le=200),
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    request_repo: PaymentRequestRepository = Depends(get_payment_request_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    payment_repo: BillingPaymentRepository = Depends(get_billing_payment_repo),
):
    items = await ListPaymentRequestsUseCase(request_repo, store_repo, payment_repo).execute(status, limit)
    return PaymentRequestListResponse(items=[PaymentRequestResponse(**vars(i)) for i in items])


class DismissPaymentRequestRequest(BaseModel):
    note: str = Field(min_length=3, max_length=500)


@router.post("/payment-requests/{request_id}/dismiss")
async def dismiss_payment_request(
    request_id: UUID,
    dto: DismissPaymentRequestRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.PAYMENTS_RECORD)),
    request_repo: PaymentRequestRepository = Depends(get_payment_request_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """Saca la solicitud de la bandeja con una nota ("pagara el lunes")."""
    request = await DismissPaymentRequestUseCase(request_repo).execute(request_id, by=actor.id, note=dto.note)
    await PlatformAuditor(platform_log).record(
        actor,
        PlatformAction.PAYMENT_REQUEST_DISMISSED,
        store_id=request.store_id,
        after={"request_id": request_id},
        reason=dto.note,
    )
    return {"ok": True}


class PlatformAuditEntryResponse(BaseModel):
    id: UUID
    created_at: datetime
    actor_email: str
    action: str
    store_id: UUID | None = None
    before: dict | None = None
    after: dict | None = None
    reason: str | None = None


class PlatformAuditResponse(BaseModel):
    items: list[PlatformAuditEntryResponse]


@router.get("/audit", response_model=PlatformAuditResponse)
async def platform_audit(
    store_id: UUID | None = None,
    actor_id: UUID | None = None,
    action: str | None = Query(default=None, max_length=60),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _actor: PlatformActor = Depends(require_platform_permission(P.AUDIT_READ)),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    entries = await platform_log.list(
        store_id=store_id, actor_id=actor_id, action=action, limit=limit, offset=offset
    )
    return PlatformAuditResponse(
        items=[
            PlatformAuditEntryResponse(
                id=e.id,
                created_at=e.created_at,
                actor_email=e.actor_email,
                action=e.action,
                store_id=e.store_id,
                before=e.before,
                after=e.after,
                reason=e.reason,
            )
            for e in entries
        ]
    )


# --- Lecturas del panel (PLAN.md §6.1-§6.3) ----------------------------------------


class LastPaymentResponse(BaseModel):
    paid_at: datetime
    amount: Decimal
    months: int
    method: str | None = None


class StoreListItemResponse(BaseModel):
    id: UUID
    name: str
    state: str
    subscription_status: str
    access_level: str
    next_billing_date: datetime | None = None
    trial_expires_at: datetime | None = None
    grace_ends_at: datetime | None = None
    billing_exempt: bool = False
    monthly_amount: Decimal | None = None
    owner_name: str | None = None
    owner_email: str | None = None
    phone: str | None = None
    last_payment: LastPaymentResponse | None = None
    open_request_at: datetime | None = None
    last_sale_at: datetime | None = None
    users: int = 0
    created_at: datetime | None = None


def _list_item(summary: StoreSummary) -> StoreListItemResponse:
    store, row = summary.store, summary.row
    owner = row.owners[0] if row.owners else None
    last = row.last_payment
    return StoreListItemResponse(
        id=store.id,
        name=store.name,
        state=summary.state.value,
        subscription_status=store.subscription_status,
        access_level=store.access().level.value,
        next_billing_date=store.next_billing_date,
        trial_expires_at=store.trial_expires_at,
        grace_ends_at=store.grace_deadline,
        billing_exempt=store.billing_exempt,
        monthly_amount=summary.monthly_amount,
        owner_name=owner.full_name if owner else None,
        owner_email=owner.email if owner else None,
        phone=store.phone,
        last_payment=(
            LastPaymentResponse(paid_at=last.paid_at, amount=last.amount, months=last.months, method=last.method)
            if last
            else None
        ),
        open_request_at=row.open_request_at,
        last_sale_at=row.last_sale_at,
        users=row.users,
        created_at=row.created_at,
    )


class StoreListResponse(BaseModel):
    items: list[StoreListItemResponse]
    total: int
    counts: dict[str, int]


@router.get("/stores", response_model=StoreListResponse)
async def list_stores(
    q: str | None = Query(default=None, max_length=100),
    state: Literal["blocked", "archived", "exempt", "read_only", "grace", "trial", "due_soon", "active"] | None = None,
    requested: bool = False,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    queries: PlatformQueries = Depends(get_platform_queries),
):
    items, total, counts = await ListPlatformStoresUseCase(queries).execute(
        q=q, state=state, requested=requested, limit=limit, offset=offset
    )
    return StoreListResponse(items=[_list_item(s) for s in items], total=total, counts=counts)


class OwnerResponse(BaseModel):
    full_name: str | None = None
    email: str


class StoreHealthResponse(BaseModel):
    products: int
    sales_30d: int
    users: int
    last_sale_at: datetime | None = None


class StoreDetailResponse(StoreListItemResponse):
    owners: list[OwnerResponse]
    billing_email: str | None = None
    billing_nit: str | None = None
    billing_razon_social: str | None = None
    billing_exempt_reason: str | None = None
    read_only_since: datetime | None = None
    archive_at: datetime | None = None
    held_sales: int = 0
    health: StoreHealthResponse


@router.get("/stores/{store_id}", response_model=StoreDetailResponse)
async def get_store(
    store_id: UUID,
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    queries: PlatformQueries = Depends(get_platform_queries),
):
    """Ficha de la tienda: cobro, duenos y conteos. Sin datos del negocio."""
    detail = await GetPlatformStoreUseCase(queries).execute(store_id)
    store = detail.summary.store
    return StoreDetailResponse(
        **_list_item(detail.summary).model_dump(),
        owners=[OwnerResponse(full_name=o.full_name, email=o.email) for o in detail.summary.row.owners],
        billing_email=store.billing_email,
        billing_nit=store.billing_nit,
        billing_razon_social=store.billing_razon_social,
        billing_exempt_reason=store.billing_exempt_reason,
        read_only_since=store.access().since if store.access().level.value != "full" else None,
        archive_at=detail.archive_at,
        held_sales=detail.held_sales,
        health=StoreHealthResponse(**vars(detail.health)),
    )


class StorePaymentResponse(BaseModel):
    id: UUID
    reference: str
    amount: Decimal
    currency: str
    months: int
    paid_at: datetime
    method: str | None = None
    status: str
    recorded_by_email: str
    internal_note: str | None = None
    voided_at: datetime | None = None
    voided_by_email: str | None = None
    void_reason: str | None = None
    can_void: bool = False


class StorePaymentsResponse(BaseModel):
    items: list[StorePaymentResponse]


@router.get("/stores/{store_id}/payments", response_model=StorePaymentsResponse)
async def list_store_payments(
    store_id: UUID,
    limit: int = Query(default=50, ge=1, le=200),
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    payment_repo: BillingPaymentRepository = Depends(get_billing_payment_repo),
):
    payments = await payment_repo.list_by_store(store_id, limit=limit)
    latest = await payment_repo.latest_confirmed(store_id)
    return StorePaymentsResponse(
        items=[
            StorePaymentResponse(
                id=p.id,
                reference=p.reference,
                amount=p.amount,
                currency=p.currency,
                months=p.months,
                paid_at=p.paid_at,
                method=p.method,
                status=p.status,
                recorded_by_email=p.recorded_by_email,
                internal_note=p.internal_note,
                voided_at=p.voided_at,
                voided_by_email=p.voided_by_email,
                void_reason=p.void_reason,
                can_void=latest is not None and latest.id == p.id and p.previous_state is not None,
            )
            for p in payments
        ]
    )


class StoreHistoryItemResponse(BaseModel):
    id: UUID
    created_at: datetime | None = None
    reason: str
    changed_by_email: str
    old_values: dict
    new_values: dict


class StoreHistoryResponse(BaseModel):
    items: list[StoreHistoryItemResponse]


@router.get("/stores/{store_id}/history", response_model=StoreHistoryResponse)
async def store_history(
    store_id: UUID,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _actor: PlatformActor = Depends(require_platform_permission(P.AUDIT_READ)),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
):
    """Historial interno de cobro (con motivos y personal: solo para Plataforma)."""
    entries = await audit_repo.list_by_store(store_id, limit=limit, offset=offset)
    return StoreHistoryResponse(
        items=[
            StoreHistoryItemResponse(
                id=e.id,
                created_at=e.created_at,
                reason=e.reason,
                changed_by_email=e.changed_by_email,
                old_values=e.old_values or {},
                new_values=e.new_values or {},
            )
            for e in entries
        ]
    )


class PaymentPreviewResponse(BaseModel):
    next_billing_date: datetime
    held_sales: int
    suggested_amount: Decimal | None = None
    currently: str


@router.get("/stores/{store_id}/payment-preview", response_model=PaymentPreviewResponse)
async def payment_preview(
    store_id: UUID,
    months: int = Query(default=1, ge=1, le=12),
    paid_at: datetime | None = None,
    _actor: PlatformActor = Depends(require_platform_permission(P.PAYMENTS_RECORD)),
    store_repo: StoreRepository = Depends(get_store_repo),
    queries: PlatformQueries = Depends(get_platform_queries),
):
    """Hasta cuando queda al dia y cuantas ventas en espera se aplican, antes de confirmar."""
    preview = await PreviewPaymentUseCase(store_repo, queries).execute(store_id, months, paid_at)
    return PaymentPreviewResponse(**vars(preview))


class OverviewStoreResponse(BaseModel):
    id: UUID
    name: str
    date: datetime | None = None


class OverviewActivityResponse(BaseModel):
    created_at: datetime
    actor_email: str
    action: str
    store_id: UUID | None = None
    store_name: str | None = None


class OverviewResponse(BaseModel):
    counts: dict[str, int]
    open_requests: int
    oldest_request_at: datetime | None = None
    due_soon: list[OverviewStoreResponse]
    archiving_soon: list[OverviewStoreResponse]
    expected_monthly: Decimal
    paying_stores: int
    collected_month: Decimal
    collected_month_count: int
    trials_ended_30d: int
    trials_converted_30d: int
    recent: list[OverviewActivityResponse]


@router.get("/overview", response_model=OverviewResponse)
async def overview(
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    queries: PlatformQueries = Depends(get_platform_queries),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    data = await PlatformOverviewUseCase(queries, platform_log).execute()
    names: dict[UUID, str] = {}
    for entry in data.recent:
        if entry.store_id and entry.store_id not in names:
            store = await store_repo.get_by_id(entry.store_id)
            names[entry.store_id] = store.name if store else "—"
    return OverviewResponse(
        counts=data.counts,
        open_requests=data.open_requests,
        oldest_request_at=data.oldest_request_at,
        due_soon=[OverviewStoreResponse(id=s.store.id, name=s.store.name, date=s.store.next_billing_date) for s in data.due_soon],
        archiving_soon=[OverviewStoreResponse(id=s.store.id, name=s.store.name, date=at) for s, at in data.archiving_soon],
        expected_monthly=data.expected_monthly,
        paying_stores=data.paying_stores,
        collected_month=data.collected_month,
        collected_month_count=data.collected_month_count,
        trials_ended_30d=data.trials_ended_30d,
        trials_converted_30d=data.trials_converted_30d,
        recent=[
            OverviewActivityResponse(
                created_at=e.created_at,
                actor_email=e.actor_email,
                action=e.action,
                store_id=e.store_id,
                store_name=names.get(e.store_id) if e.store_id else None,
            )
            for e in data.recent
        ],
    )


# --- Zona de cuidado (PLAN.md §6.3, §9.2) ------------------------------------------


class BlockStoreRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)
    # Bloquear pide escribir el nombre de la tienda.
    confirm_name: str | None = Field(default=None, max_length=200)


async def _set_blocked(
    store_id: UUID, dto: BlockStoreRequest, blocked: bool, actor, store_repo, audit_repo, platform_log
):
    before = billing_snapshot(await store_repo.get_by_id(store_id))
    await SetStoreBlockedUseCase(store_repo, audit_repo).execute(
        store_id, blocked=blocked, reason=dto.reason, confirm_name=dto.confirm_name,
        admin_id=actor.id, admin_email=actor.email,
    )
    old, new = changed_only(before, billing_snapshot(await store_repo.get_by_id(store_id)))
    await PlatformAuditor(platform_log).record(
        actor,
        PlatformAction.STORE_BLOCKED if blocked else PlatformAction.STORE_UNBLOCKED,
        store_id=store_id,
        before=old,
        after=new,
        reason=dto.reason,
    )
    return {"ok": True}


@router.post("/stores/{store_id}/block")
async def block_store(
    store_id: UUID,
    dto: BlockStoreRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.STORES_BLOCK)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """Nadie de la tienda puede entrar. Para fraude o abuso, no por falta de pago."""
    return await _set_blocked(store_id, dto, True, actor, store_repo, audit_repo, platform_log)


@router.post("/stores/{store_id}/unblock")
async def unblock_store(
    store_id: UUID,
    dto: BlockStoreRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.STORES_BLOCK)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    return await _set_blocked(store_id, dto, False, actor, store_repo, audit_repo, platform_log)
