"""Panel de plataforma (docs/plataforma/PLAN.md §10).

Todas las rutas usan require_platform_permission: autentican a la persona y su
rol de plataforma, sin mirar el plan de su propia tienda.
"""

from uuid import UUID

import csv
import io
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from src.config.settings import settings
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
from src.application.use_cases.platform.promotions import (
    CreatePromotionInput,
    CreatePromotionUseCase,
    EndPromotionUseCase,
    ListPromotionsUseCase,
    PromotionItem,
)
from src.application.use_cases.billing.set_due_date import SetDueDateInput, SetDueDateUseCase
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
from src.application.use_cases.platform.alerts import PlatformAlerts
from src.application.use_cases.platform.team import PlatformTeam
from src.application.use_cases.platform.stores import (
    GetPlatformStoreUseCase,
    ListPlatformStoresUseCase,
    PlatformOverviewUseCase,
    PreviewPaymentUseCase,
    SetStoreBlockedUseCase,
    StoreSummary,
)
from src.application.use_cases.platform.features import (
    GetStoreFeaturesUseCase,
    ListFeaturesUseCase,
    SetStoreFeatureInput,
    SetStoreFeatureUseCase,
    feature_snapshot,
)
from src.application.use_cases.platform.plans import (
    CreatePlanInput,
    CreatePlanUseCase,
    ListPlansUseCase,
    RetirePlanUseCase,
    SetStorePlanInput,
    SetStorePlanUseCase,
    UpdatePlanInput,
    UpdatePlanUseCase,
)
from src.application.use_cases.platform.payment_requests import (
    DismissPaymentRequestUseCase,
    ListPaymentRequestsUseCase,
)
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import password_reset_email_rate_limiter
from src.presentation.api.v1.auth_recovery import send_password_reset_email
from src.domain.entities.capabilities import AREAS as CAPABILITY_AREAS
from src.domain.entities.capabilities import CAPABILITIES
from src.application.use_cases.branches.store_feature import feature_globals
from src.domain.entities.features import CATALOG as FEATURE_CATALOG
from src.domain.entities.platform_access import SUPPORT_MAX_GRACE_DAYS, PlatformPermission
from src.infrastructure.database.repositories.billing_audit_log_repository import BillingAuditLogRepository
from src.infrastructure.database.repositories.billing_payment_repository import BillingPaymentRepository
from src.infrastructure.database.queries.platform_queries import PlatformQueries
from src.infrastructure.database.repositories.payment_request_repository import PaymentRequestRepository
from src.infrastructure.database.repositories.branch_repository import BranchRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.promotion_repository import PromotionRepository
from src.infrastructure.database.repositories.platform_audit_log_repository import PlatformAuditLogRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.sync_repository import SyncRepository
from src.application.use_cases.platform.account_mail import AccountMailer, addon_mail, billing_recipients, charge_mail
from src.application.use_cases.billing.account import (
    PriceQuoter,
    preview_plan_change,
    proration_charge,
    quote_charge,
    store_ledger,
    suggested_with_balance,
)
from src.infrastructure.database.repositories.photo_provider_repository import PhotoProviderRepository
from src.infrastructure.services.photo_storages import PhotoStorages
from src.presentation.dependencies import (
    get_photo_provider_repo,
    get_photo_storages,
    get_branch_repo,
    get_billing_audit_log_repo,
    get_billing_notifier,
    get_billing_payment_repo,
    get_billing_charge_repo,
    get_addon_repo,
    get_store_request_repo,
    get_platform_actor,
    get_payment_request_repo,
    get_plan_repo,
    get_promotion_repo,
    get_platform_queries,
    get_platform_audit_log_repo,
    get_store_feature_repo,
    get_email_sender,
    get_user_repo,
    get_store_repo,
    get_sync_repo,
    require_platform_permission,
)
from src.presentation.rate_limiting import enforce, private_key

P = PlatformPermission
BILLING_TZ = ZoneInfo("America/La_Paz")
router = APIRouter(prefix="/platform", tags=["platform"])


class PlatformMeResponse(BaseModel):
    id: UUID
    email: str
    full_name: str | None = None
    role: str
    permissions: list[str]


def get_platform_alerts(
    user_repo: UserRepository = Depends(get_user_repo),
    email_sender=Depends(get_email_sender),
) -> PlatformAlerts:
    return PlatformAlerts(user_repo, email_sender)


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
        raise ForbiddenError(f"Tu rol permite extender hasta {SUPPORT_MAX_GRACE_DAYS} días")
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
    charge_repo=Depends(get_billing_charge_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    branch_repo: BranchRepository = Depends(get_branch_repo),
    addon_repo=Depends(get_addon_repo),
):
    """Registra un pago confirmado y reactiva la tienda. Repetirlo con la misma
    referencia no cambia nada (already_applied=true). Cada mes pagado queda como un cargo
    con sus líneas (Fase 5b)."""
    before = billing_snapshot(await store_repo.get_by_id(store_id))
    result = await ActivateSubscriptionUseCase(
        store_repo,
        audit_repo,
        payment_repo,
        sync_repo,
        notifier,
        request_repo,
        charge_repo=charge_repo,
        quoter=PriceQuoter(plan_repo, promo_repo, branch_repo, addon_repo),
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


class SetDueDateRequest(BaseModel):
    date: date
    reason: str = Field(min_length=3, max_length=500)


class SetDueDateResponse(BaseModel):
    field: str
    before: datetime | None = None
    after: datetime
    reactivated: bool
    held_sales_applied: int = 0


@router.post("/stores/{store_id}/due-date", response_model=SetDueDateResponse)
async def set_due_date(
    store_id: UUID,
    dto: SetDueDateRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    sync_repo: SyncRepository = Depends(get_sync_repo),
    notifier: BillingNotifier = Depends(get_billing_notifier),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    alerts: PlatformAlerts = Depends(get_platform_alerts),
):
    """Corregir vencimiento (Planes v2 §3.1): fecha y estado juntos, como un pago sin monto."""
    store = await store_repo.get_by_id(store_id)
    before = billing_snapshot(store)
    result = await SetDueDateUseCase(store_repo, audit_repo, sync_repo, notifier).execute(
        SetDueDateInput(store_id=store_id, day=dto.date, reason=dto.reason, admin_id=actor.id, admin_email=actor.email)
    )
    old, new = changed_only(before, billing_snapshot(await store_repo.get_by_id(store_id)))
    if result.field == "trial_expires_at":
        old = {**(old or {}), "trial_expires_at": result.before}
        new = {**(new or {}), "trial_expires_at": result.after}
    await PlatformAuditor(platform_log).record(
        actor, PlatformAction.DUE_DATE_CHANGED, store_id=store_id, before=old, after=new, reason=dto.reason
    )
    what = "Fin de la prueba" if result.field == "trial_expires_at" else "Vence"

    def fmt(value: datetime | None) -> str:
        return value.astimezone(BILLING_TZ).strftime("%d/%m/%Y") if value else "—"

    await alerts.notify(
        actor,
        f"Vencimiento corregido: {store.name if store else store_id}",
        [f"{what}: {fmt(result.before)} → {fmt(result.after)}"],
        dto.reason,
    )
    return SetDueDateResponse(**vars(result))


class UpdateStorePlanRequest(BaseModel):
    """Plan de cobro de una tienda: plan, precio especial y exención (PLAN §6.6).
    Solo cambia lo que se manda; `custom_price: null` quita el precio especial."""

    billing_exempt: bool | None = None
    plan_code: str | None = Field(default=None, max_length=40)
    custom_price: Decimal | None = Field(default=None, ge=0, le=100000, max_digits=12, decimal_places=2)
    reason: str = Field(min_length=3, max_length=500)
    # Al quitar la exencion: proxima fecha de cobro (por defecto en un mes).
    next_billing_date: datetime | None = None
    # Fase 5b (§14.12.5): cómo vale un cambio de plan a mitad de período.
    change_mode: Literal["next_period", "prorated", "trial"] = "next_period"
    trial_days: int | None = Field(default=None, ge=1, le=90)


class UpdateStorePlanResponse(BaseModel):
    changed: bool
    # Con "proporcional": el cargo de los días que faltan.
    charge_id: UUID | None = None
    charge_amount: Decimal | None = None
    # Con "prueba": las funciones que se activaron y hasta cuándo.
    trial_features: list[str] = []
    trial_ends_at: datetime | None = None
    billing_exempt: bool
    next_billing_date: datetime | None = None
    plan_code: str
    custom_price: Decimal | None = None


@router.patch("/stores/{store_id}/plan", response_model=UpdateStorePlanResponse)
async def update_store_plan(
    background: BackgroundTasks,
    store_id: UUID,
    dto: UpdateStorePlanRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    alerts: PlatformAlerts = Depends(get_platform_alerts),
    charge_repo=Depends(get_billing_charge_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    branch_repo: BranchRepository = Depends(get_branch_repo),
    feature_repo: StoreFeatureRepository = Depends(get_store_feature_repo),
    addon_repo=Depends(get_addon_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    email_sender=Depends(get_email_sender),
):
    before_store = await store_repo.get_by_id(store_id)
    if before_store is None:
        raise HTTPException(status_code=404, detail="Tienda no encontrada")
    before = billing_snapshot(before_store)
    changed_exempt = changed_plan = False
    exempt_result = None
    now = datetime.now(UTC)
    auditor = PlatformAuditor(platform_log)

    if dto.change_mode == "trial":
        return await _plan_trial(dto, before_store, actor, store_repo, plan_repo, feature_repo, audit_repo, auditor, now)

    proration = None
    if dto.change_mode == "prorated":
        if not dto.plan_code or dto.plan_code == before_store.plan_code:
            raise HTTPException(status_code=400, detail="Elige un plan distinto para cobrar la diferencia")
        preview = await preview_plan_change(before_store, dto.plan_code, PriceQuoter(plan_repo, promo_repo, branch_repo, addon_repo), now)
        if preview.proration is None:
            raise HTTPException(status_code=409, detail=preview.prorate_blocked or "No se puede prorratear")
        proration = preview.proration

    if dto.plan_code is not None or "custom_price" in dto.model_fields_set:
        plan_result = await SetStorePlanUseCase(store_repo, plan_repo, audit_repo).execute(
            SetStorePlanInput(
                store_id=store_id,
                reason=dto.reason,
                admin_id=actor.id,
                admin_email=actor.email,
                plan_code=dto.plan_code,
                custom_price=dto.custom_price,
                set_custom_price="custom_price" in dto.model_fields_set,
            )
        )
        changed_plan = plan_result.changed
    if dto.billing_exempt is not None:
        exempt_result = await SetBillingExemptUseCase(store_repo, audit_repo).execute(
            SetBillingExemptInput(
                store_id=store_id,
                exempt=dto.billing_exempt,
                reason=dto.reason,
                admin_id=actor.id,
                admin_email=actor.email,
                next_billing_date=dto.next_billing_date,
            )
        )
        changed_exempt = exempt_result.changed

    after_store = await store_repo.get_by_id(store_id)
    charge = None
    if proration is not None and changed_plan:
        plan = (await plan_repo.current()).get(after_store.plan_code)
        name = plan.name if plan is not None else after_store.plan_code
        charge = proration_charge(
            after_store, proration, f"Cambio al plan {name}", actor.email, f"plan:{after_store.plan_code}:{now.date().isoformat()}"
        )
        charge.note = dto.reason
        if await charge_repo.add_if_new(charge):
            await auditor.record(
                actor,
                PlatformAction.CHARGE_CREATED,
                store_id=store_id,
                after={"charge_id": charge.id, "concept": charge.concept, "amount": charge.amount, "how": proration.explanation},
                reason=dto.reason,
            )
            # Fase 5f: el dueño se entera del cargo, con su cuenta.
            mail = charge_mail(after_store, await billing_recipients(after_store, user_repo), charge, proration.explanation)
            background.add_task(AccountMailer(email_sender).send, mail)
        else:
            charge = None
    if changed_plan or changed_exempt:
        old, new = changed_only(before, billing_snapshot(after_store))
        action = PlatformAction.EXEMPT_CHANGED if changed_exempt and not changed_plan else PlatformAction.STORE_PLAN_CHANGED
        await auditor.record(actor, action, store_id=store_id, before=old, after=new, reason=dto.reason)
    if changed_exempt and after_store.billing_exempt:
        # Sin cobro = deja de pagar: tan sensible como cambiar un precio.
        await alerts.notify(actor, f"Tienda sin cobro: {after_store.name}", [f"{after_store.name} ya no paga."], dto.reason)
    return UpdateStorePlanResponse(
        changed=changed_plan or changed_exempt,
        billing_exempt=after_store.billing_exempt,
        next_billing_date=after_store.next_billing_date,
        plan_code=after_store.plan_code,
        custom_price=after_store.custom_price,
        charge_id=charge.id if charge else None,
        charge_amount=charge.amount if charge else None,
    )


async def _plan_trial(dto, store, actor, store_repo, plan_repo, feature_repo, audit_repo, auditor, now) -> UpdateStorePlanResponse:
    """Prueba del plan nuevo: el plan no cambia; las funciones que suma se activan a mano con
    fecha de fin. Al vencer vuelven atrás solas (en Multi-sucursal, las extras quedan en solo
    lectura, 4d)."""
    if not dto.plan_code or not dto.trial_days:
        raise HTTPException(status_code=400, detail="Para una prueba elige el plan y los días")
    plans = await plan_repo.current()
    new, current = plans.get(dto.plan_code), plans.get(store.plan_code)
    if new is None:
        raise HTTPException(status_code=404, detail="Plan no encontrado")
    added = [key for key in new.features if key not in (current.features if current else [])]
    if not added:
        raise HTTPException(status_code=409, detail="El plan nuevo no suma funciones para probar")
    ends = now + timedelta(days=dto.trial_days)
    for key in added:
        result = await SetStoreFeatureUseCase(store_repo, plan_repo, feature_repo, audit_repo).execute(
            SetStoreFeatureInput(
                store_id=store.id,
                feature=key,
                mode="on",
                reason=f"Prueba del plan {new.name}: {dto.reason}",
                admin_id=actor.id,
                admin_email=actor.email,
                limit_value=new.branches_max if key == "multi_branch" else None,
                expires_at=ends,
            ),
            feature_globals(),
        )
        if result.changed:
            old, after = changed_only(feature_snapshot(result.before), feature_snapshot(result.after))
            await auditor.record(
                actor,
                PlatformAction.FEATURE_CHANGED,
                store_id=store.id,
                before={"feature": key, **old},
                after={"feature": key, **after, "trial_of_plan": new.code},
                reason=dto.reason,
            )
    return UpdateStorePlanResponse(
        changed=True,
        billing_exempt=store.billing_exempt,
        next_billing_date=store.next_billing_date,
        plan_code=store.plan_code,
        custom_price=store.custom_price,
        trial_features=added,
        trial_ends_at=ends,
    )


MAX_BRANCHES = 50


class PlanResponse(BaseModel):
    code: str
    name: str
    monthly_price: Decimal
    extra_branch_price: Decimal | None = None
    branches_included: int = 1
    branches_max: int | None = None
    currency: str
    is_public: bool
    description: str | None = None
    features: list[str] = []
    effective_from: datetime
    created_by_email: str | None = None
    retired_at: datetime | None = None


class PlanItemResponse(PlanResponse):
    stores: int
    custom_price_stores: int
    plan_price_stores: int
    history: list[PlanResponse]


class PlanListResponse(BaseModel):
    items: list[PlanItemResponse]


def _plan(plan) -> PlanResponse:
    return PlanResponse(
        code=plan.code,
        name=plan.name,
        monthly_price=plan.monthly_price,
        extra_branch_price=plan.extra_branch_price,
        branches_included=plan.branches_included,
        branches_max=plan.branches_max,
        currency=plan.currency,
        is_public=plan.is_public,
        description=plan.description,
        features=list(plan.features),
        effective_from=plan.effective_from,
        created_by_email=plan.created_by_email,
        retired_at=plan.retired_at,
    )


class CreatePlanRequest(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    monthly_price: Decimal | None = Field(default=None, gt=0, le=100000)
    extra_branch_price: Decimal | None = Field(default=None, ge=0, le=100000)
    # Fase 5a: sucursales en el precio base y tope con Multi-sucursal (None = sin tope).
    branches_included: int | None = Field(default=None, ge=1, le=MAX_BRANCHES)
    branches_max: int | None = Field(default=None, ge=1, le=MAX_BRANCHES)
    description: str | None = Field(default=None, max_length=300)
    features: list[str] | None = None
    is_public: bool = False
    copy_from: str | None = Field(default=None, max_length=40)
    reason: str = Field(min_length=3, max_length=500)


class RetirePlanRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


@router.post("/plans", response_model=PlanResponse, status_code=201)
async def create_plan(
    dto: CreatePlanRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.PLANS_MANAGE)),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """Plan nuevo (Planes v2 §3.3). Empieza sin tiendas: se asigna desde la ficha de cada una."""
    plan = await CreatePlanUseCase(plan_repo).execute(
        CreatePlanInput(
            name=dto.name,
            actor_email=actor.email,
            reason=dto.reason,
            monthly_price=dto.monthly_price,
            extra_branch_price=dto.extra_branch_price,
            branches_included=dto.branches_included,
            branches_max=dto.branches_max,
            description=dto.description,
            features=dto.features,
            is_public=dto.is_public,
            copy_from=dto.copy_from,
        )
    )
    body = _plan(plan)
    after = body.model_dump(mode="json", exclude={"effective_from", "created_by_email", "retired_at"})
    if dto.copy_from:
        after["copy_from"] = dto.copy_from
    await PlatformAuditor(platform_log).record(actor, PlatformAction.PLAN_CREATED, after=after, reason=dto.reason)
    return body


@router.post("/plans/{code}/retire", response_model=PlanResponse)
async def retire_plan(
    code: str,
    dto: RetirePlanRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.PLANS_MANAGE)),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    queries: PlatformQueries = Depends(get_platform_queries),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """Retirar (Planes v2 §3.3): solo sin tiendas; deja de poder elegirse y su historia queda."""
    plan = await RetirePlanUseCase(plan_repo, queries.store_rows).execute(code, actor.email)
    await PlatformAuditor(platform_log).record(
        actor, PlatformAction.PLAN_RETIRED, before={"code": code, "name": plan.name},
        after={"code": code, "retired": True}, reason=dto.reason,
    )
    return _plan(plan)


class PromotionResponse(BaseModel):
    id: UUID
    name: str
    plan_code: str
    plan_name: str
    plan_price: Decimal | None = None
    monthly_price: Decimal
    starts_at: datetime
    ends_at: datetime
    status: str
    for_stores: bool
    store_names: list[str] = []
    paying_stores: int = 0
    reason: str
    created_by_email: str
    created_at: datetime
    ended_at: datetime | None = None
    ended_by_email: str | None = None
    end_reason: str | None = None


class PromotionListResponse(BaseModel):
    items: list[PromotionResponse]


class CreatePromotionRequest(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    plan_code: str = Field(max_length=40)
    monthly_price: Decimal = Field(gt=0, le=100000, max_digits=12, decimal_places=2)
    starts_on: date
    ends_on: date
    # Vacío: todo el plan.
    store_ids: list[UUID] = Field(default_factory=list, max_length=200)
    reason: str = Field(min_length=3, max_length=500)


class CreatePromotionResponse(BaseModel):
    promotion: PromotionResponse
    skipped_stores: list[str]


class EndPromotionRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


def _promotion(item: PromotionItem) -> PromotionResponse:
    p = item.promotion
    return PromotionResponse(
        id=p.id,
        name=p.name,
        plan_code=p.plan_code,
        plan_name=item.plan_name,
        plan_price=item.plan_price,
        monthly_price=p.monthly_price,
        starts_at=p.starts_at,
        ends_at=p.ends_at,
        status=item.status,
        for_stores=p.for_stores,
        store_names=item.store_names,
        paying_stores=item.paying_stores,
        reason=p.reason,
        created_by_email=p.created_by_email,
        created_at=p.created_at,
        ended_at=p.ended_at,
        ended_by_email=p.ended_by_email,
        end_reason=p.end_reason,
    )


def _bo(day: datetime) -> str:
    return day.astimezone(BILLING_TZ).strftime("%d/%m/%Y")


@router.get("/promotions", response_model=PromotionListResponse)
async def list_promotions(
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    queries: PlatformQueries = Depends(get_platform_queries),
):
    """Promociones (Planes v2 §3.4): vigentes, programadas y terminadas."""
    items = await ListPromotionsUseCase(promo_repo, plan_repo, queries.store_rows).execute()
    return PromotionListResponse(items=[_promotion(i) for i in items])


@router.post("/promotions", response_model=CreatePromotionResponse, status_code=201)
async def create_promotion(
    dto: CreatePromotionRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.PLANS_MANAGE)),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    queries: PlatformQueries = Depends(get_platform_queries),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    alerts: PlatformAlerts = Depends(get_platform_alerts),
):
    """Promoción con inicio y fin, para todo el plan o tiendas elegidas. Avisa a los admins."""
    result = await CreatePromotionUseCase(promo_repo, plan_repo, store_repo, queries.store_rows).execute(
        CreatePromotionInput(
            name=dto.name,
            plan_code=dto.plan_code,
            monthly_price=dto.monthly_price,
            starts_on=dto.starts_on,
            ends_on=dto.ends_on,
            reason=dto.reason,
            actor_email=actor.email,
            store_ids=dto.store_ids,
        )
    )
    items = await ListPromotionsUseCase(promo_repo, plan_repo, queries.store_rows).execute()
    item = next(i for i in items if i.promotion.id == result.promotion.id)
    p = result.promotion
    who = f"{len(p.store_ids)} tiendas elegidas" if p.for_stores else f"todo el plan {item.plan_name}"
    await PlatformAuditor(platform_log).record(
        actor,
        PlatformAction.PROMOTION_CREATED,
        after={
            "id": str(p.id), "name": p.name, "plan_code": p.plan_code, "monthly_price": f"{p.monthly_price:.2f}",
            "plan_price": f"{result.plan_price:.2f}", "starts_at": p.starts_at.isoformat(),
            "ends_at": p.ends_at.isoformat(), "stores": len(p.store_ids),
        },
        reason=dto.reason,
    )
    await alerts.notify(
        actor,
        f"Promoción nueva: {p.name}",
        [
            f"Bs {p.monthly_price:.2f} al mes en lugar de Bs {result.plan_price:.2f}, para {who}.",
            f"Del {_bo(p.starts_at)} al {_bo(p.ends_at)}.",
        ],
        dto.reason,
    )
    return CreatePromotionResponse(promotion=_promotion(item), skipped_stores=result.skipped_stores)


@router.post("/promotions/{promotion_id}/end", response_model=PromotionResponse)
async def end_promotion(
    promotion_id: UUID,
    dto: EndPromotionRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.PLANS_MANAGE)),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    queries: PlatformQueries = Depends(get_platform_queries),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    alerts: PlatformAlerts = Depends(get_platform_alerts),
):
    """Terminar antes de su fecha: desde ahora pagan el precio normal. Lo ya cobrado no cambia."""
    ended = await EndPromotionUseCase(promo_repo).execute(promotion_id, actor.email, dto.reason)
    await PlatformAuditor(platform_log).record(
        actor, PlatformAction.PROMOTION_ENDED, before={"id": str(ended.id), "name": ended.name,
                                                       "ends_at": ended.ends_at.isoformat()},
        after={"ended_at": ended.ended_at.isoformat() if ended.ended_at else None}, reason=dto.reason,
    )
    await alerts.notify(actor, f"Promoción terminada: {ended.name}",
                        [f"Terminó antes de su fecha ({_bo(ended.ends_at)}). Desde ahora, precio normal."], dto.reason)
    items = await ListPromotionsUseCase(promo_repo, plan_repo, queries.store_rows).execute()
    return _promotion(next(i for i in items if i.promotion.id == ended.id))


@router.get("/plans", response_model=PlanListResponse)
async def list_plans(
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    queries: PlatformQueries = Depends(get_platform_queries),
):
    items = await ListPlansUseCase(plan_repo, queries.store_rows).execute()
    return PlanListResponse(
        items=[
            PlanItemResponse(
                **_plan(item.plan).model_dump(),
                stores=item.stores,
                custom_price_stores=item.custom_price_stores,
                plan_price_stores=item.plan_price_stores,
                history=[_plan(p) for p in item.history],
            )
            for item in items
        ]
    )


class UpdatePlanRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    monthly_price: Decimal | None = Field(default=None, ge=0, le=100000, max_digits=12, decimal_places=2)
    extra_branch_price: Decimal | None = Field(default=None, ge=0, le=100000, max_digits=12, decimal_places=2)
    branches_included: int | None = Field(default=None, ge=1, le=MAX_BRANCHES)
    # Con la clave y null: sin tope.
    branches_max: int | None = Field(default=None, ge=1, le=MAX_BRANCHES)
    is_public: bool | None = None
    description: str | None = Field(default=None, max_length=300)
    # Claves de funciones incluidas (ver GET /platform/features); sin la clave no cambian.
    features: list[str] | None = Field(default=None, max_length=20)
    # Las tiendas actuales del plan se quedan con el precio de antes (precio especial).
    keep_current_prices: bool = False
    reason: str = Field(min_length=3, max_length=500)


class UpdatePlanResponse(BaseModel):
    changed: bool
    plan: PlanResponse
    kept_stores: int


@router.put("/plans/{code}", response_model=UpdatePlanResponse)
async def update_plan(
    code: str,
    dto: UpdatePlanRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.PLANS_MANAGE)),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    alerts: PlatformAlerts = Depends(get_platform_alerts),
):
    """Cambiar un precio no toca lo cobrado: vale desde ahora (PLAN §6.6)."""
    result = await UpdatePlanUseCase(plan_repo, store_repo).execute(
        UpdatePlanInput(
            code=code,
            reason=dto.reason,
            actor_email=actor.email,
            name=dto.name,
            monthly_price=dto.monthly_price,
            extra_branch_price=dto.extra_branch_price,
            clear_extra_branch_price="extra_branch_price" in dto.model_fields_set and dto.extra_branch_price is None,
            branches_included=dto.branches_included,
            branches_max=dto.branches_max,
            set_branches_max="branches_max" in dto.model_fields_set,
            is_public=dto.is_public,
            description=dto.description,
            features=dto.features,
            keep_current_prices=dto.keep_current_prices,
        )
    )
    if result.changed:
        old, new = changed_only(_plan(result.before).model_dump(mode="json"), _plan(result.after).model_dump(mode="json"))
        old.pop("effective_from", None), new.pop("effective_from", None)
        old.pop("created_by_email", None), new.pop("created_by_email", None)
        if result.kept_store_ids:
            new["kept_stores"] = len(result.kept_store_ids)
        await PlatformAuditor(platform_log).record(
            actor, PlatformAction.PLAN_UPDATED, before={"code": code, **old}, after={"code": code, **new}, reason=dto.reason
        )
        prices = [
            f"{label}: Bs {old.get(key) or '—'} → Bs {new.get(key) or '—'}"
            for key, label in (("monthly_price", "Precio al mes"), ("extra_branch_price", "Sucursal extra"))
            if key in new
        ]
        if prices:
            await alerts.notify(actor, f"Precio del plan {result.after.name} cambiado", prices, dto.reason)
    return UpdatePlanResponse(changed=result.changed, plan=_plan(result.after), kept_stores=len(result.kept_store_ids))


class CapabilityResponse(BaseModel):
    key: str
    name: str
    description: str
    who: list[str]
    kind: str
    feature: str | None = None
    # Solo opcionales: interruptor global y planes que la incluyen.
    global_on: bool | None = None
    plans: list[str] = []


class CapabilityAreaResponse(BaseModel):
    name: str
    items: list[CapabilityResponse]


class CapabilityListResponse(BaseModel):
    areas: list[CapabilityAreaResponse]
    plans: list[str]


@router.get("/capabilities", response_model=CapabilityListResponse)
async def list_capabilities(
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    plan_repo: PlanRepository = Depends(get_plan_repo),
):
    """Catálogo de funcionalidades (Planes v2 §3.2): básicas en todos los planes, opcionales por plan."""
    plans = list((await plan_repo.current()).values())
    globals_on = feature_globals()
    areas = []
    for area in CAPABILITY_AREAS:
        items = []
        for c in CAPABILITIES:
            if c.area != area:
                continue
            optional = c.feature is not None
            items.append(
                CapabilityResponse(
                    key=c.key,
                    name=c.name,
                    description=c.description,
                    who=list(c.who),
                    kind=c.kind,
                    feature=c.feature,
                    global_on=globals_on.get(c.feature, False) if optional else None,
                    plans=[p.name for p in plans if c.feature in p.features] if optional else [p.name for p in plans],
                )
            )
        if items:
            areas.append(CapabilityAreaResponse(name=area, items=items))
    return CapabilityListResponse(areas=areas, plans=[p.name for p in plans])


class FeatureCatalogItemResponse(BaseModel):
    key: str
    name: str
    description: str
    limit_label: str | None = None
    global_setting: str | None
    global_on: bool
    plans: list[str]
    stores: int
    manual_stores: int
    # Fase 5d: precio al mes como complemento (None = no se vende aparte).
    addon_price: Decimal | None = None


class FeatureCatalogResponse(BaseModel):
    items: list[FeatureCatalogItemResponse]


@router.get("/features", response_model=FeatureCatalogResponse)
async def list_features(
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    feature_repo: StoreFeatureRepository = Depends(get_store_feature_repo),
    queries: PlatformQueries = Depends(get_platform_queries),
    addon_repo=Depends(get_addon_repo),
):
    """Catálogo de funciones: en qué planes vienen, cuántas tiendas la tienen y el global."""
    items = await ListFeaturesUseCase(plan_repo, feature_repo, queries.store_rows).execute(feature_globals())
    prices = await addon_repo.prices()
    return FeatureCatalogResponse(
        items=[
            FeatureCatalogItemResponse(
                key=i.feature.key,
                name=i.feature.name,
                description=i.feature.description,
                limit_label=i.feature.limit_label,
                global_setting=i.feature.global_setting,
                global_on=i.global_on,
                plans=i.plans,
                stores=i.stores,
                manual_stores=i.manual_stores,
                addon_price=prices.get(i.feature.key),
            )
            for i in items
        ]
    )


class StoreFeatureResponse(BaseModel):
    key: str
    name: str
    description: str
    limit_label: str | None = None
    in_plan: bool
    # Le corresponde (plan o fila manual); `active` además exige el global encendido.
    entitled: bool
    active: bool
    origin: Literal["plan", "manual"] | None = None
    global_on: bool
    limit: int | None = None
    expires_at: datetime | None = None
    note: str | None = None
    granted_by_email: str | None = None
    granted_at: datetime | None = None
    # Última fila manual si ya venció: la tienda volvió a lo de su plan.
    expired_at: datetime | None = None
    expired_enabled: bool | None = None
    expired_note: str | None = None
    # Fase 5d: la fila manual se cobra como complemento, y el precio del catálogo.
    charged: bool = False
    addon_price: Decimal | None = None


class StoreFeaturesResponse(BaseModel):
    plan_name: str | None = None
    items: list[StoreFeatureResponse]


def _feature(state, addon_price: Decimal | None = None) -> StoreFeatureResponse:
    manual, expired = state.manual, state.expired
    return StoreFeatureResponse(
        key=state.feature.key,
        name=state.feature.name,
        description=state.feature.description,
        limit_label=state.feature.limit_label,
        in_plan=state.in_plan,
        entitled=state.entitled,
        active=state.active,
        origin=state.origin,
        global_on=state.global_on,
        limit=state.limit,
        expires_at=state.expires_at,
        note=manual.note if manual else None,
        granted_by_email=manual.granted_by_email if manual else None,
        granted_at=manual.granted_at if manual else None,
        expired_at=expired.expires_at if expired else None,
        expired_enabled=expired.enabled if expired else None,
        expired_note=expired.note if expired else None,
        charged=bool(manual.charged) if manual else False,
        addon_price=addon_price,
    )


@router.get("/stores/{store_id}/features", response_model=StoreFeaturesResponse)
async def store_features(
    store_id: UUID,
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    store_repo: StoreRepository = Depends(get_store_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    feature_repo: StoreFeatureRepository = Depends(get_store_feature_repo),
    addon_repo=Depends(get_addon_repo),
):
    result = await GetStoreFeaturesUseCase(store_repo, plan_repo, feature_repo).execute(store_id, feature_globals())
    prices = await addon_repo.prices()
    return StoreFeaturesResponse(
        plan_name=result.plan_name, items=[_feature(s, prices.get(s.feature.key)) for s in result.items]
    )


class SetStoreFeatureRequest(BaseModel):
    """on/off: fila manual que gana sobre el plan. plan: se borra la fila y manda el plan."""

    mode: Literal["on", "off", "plan"]
    limit_value: int | None = Field(default=None, ge=1, le=50)
    expires_at: datetime | None = None
    # Queda como nota de la fila y como motivo en el registro.
    reason: str = Field(min_length=3, max_length=500)
    # Fase 5d: cobrarla como complemento (necesita precio en el catálogo y que el plan no la
    # traiga) y, opcional, cobrar hoy los días que faltan del período.
    charged: bool = False
    prorate_now: bool = False


class SetStoreFeatureResponse(BaseModel):
    changed: bool
    feature: StoreFeatureResponse
    charge_amount: Decimal | None = None


@router.put("/stores/{store_id}/features/{feature}", response_model=SetStoreFeatureResponse)
async def set_store_feature(
    background: BackgroundTasks,
    store_id: UUID,
    feature: str,
    dto: SetStoreFeatureRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.FEATURES_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    feature_repo: StoreFeatureRepository = Depends(get_store_feature_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    addon_repo=Depends(get_addon_repo),
    charge_repo=Depends(get_billing_charge_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    email_sender=Depends(get_email_sender),
):
    price = None
    if dto.charged:
        price = (await addon_repo.prices()).get(feature)
        store = await store_repo.get_by_id(store_id)
        plan = (await plan_repo.current()).get(store.plan_code) if store else None
        if dto.mode != "on":
            raise HTTPException(status_code=400, detail="Solo se cobra una función encendida")
        if price is None:
            raise HTTPException(status_code=400, detail="Esta función no tiene precio de complemento (ponlo en Funcionalidades)")
        if plan is not None and feature in plan.features:
            raise HTTPException(status_code=400, detail="El plan de la tienda ya incluye esta función: no se cobra aparte")
        if store is not None and (store.billing_exempt or store.custom_price is not None):
            raise HTTPException(
                status_code=400,
                detail="La tienda tiene precio especial o está exenta: el complemento no se suma (ajusta el precio especial)",
            )
    quote = None
    if dto.charged and dto.prorate_now:
        # Antes de guardar: si no hay período pagado (tienda en prueba), no se toca nada.
        quote = quote_charge(store, None, price, datetime.now(UTC))
    result = await SetStoreFeatureUseCase(store_repo, plan_repo, feature_repo, audit_repo).execute(
        SetStoreFeatureInput(
            store_id=store_id,
            feature=feature,
            mode=dto.mode,
            reason=dto.reason,
            admin_id=actor.id,
            admin_email=actor.email,
            limit_value=dto.limit_value,
            expires_at=dto.expires_at,
            charged=dto.charged,
        ),
        feature_globals(),
    )
    if result.changed:
        old, new = changed_only(feature_snapshot(result.before), feature_snapshot(result.after))
        await PlatformAuditor(platform_log).record(
            actor,
            PlatformAction.FEATURE_CHANGED,
            store_id=store_id,
            before={"feature": feature, **old},
            after={"feature": feature, **new},
            reason=dto.reason,
        )
    charge = None
    was_charged = bool(result.before.manual and result.before.manual.charged)
    if quote is not None and quote.proration is not None and not was_charged:
        name = result.after.feature.name
        charge = proration_charge(
            store, quote.proration, f"Complemento {name}", actor.email, f"addon:{feature}:{datetime.now(UTC).date().isoformat()}"
        )
        charge.note = dto.reason
        if await charge_repo.add_if_new(charge):
            await PlatformAuditor(platform_log).record(
                actor,
                PlatformAction.CHARGE_CREATED,
                store_id=store_id,
                after={"charge_id": charge.id, "concept": charge.concept, "amount": charge.amount, "how": quote.proration.explanation},
                reason=dto.reason,
            )
        else:
            charge = None
    if dto.charged and price is not None and not was_charged and result.changed:
        # Fase 5e: se le sumó un complemento cobrado; el dueño se entera por correo.
        store = await store_repo.get_by_id(store_id)
        recipients = await billing_recipients(store, user_repo)
        mail = addon_mail(store, recipients, feature, price, charge.amount if charge else None)
        background.add_task(AccountMailer(email_sender).send, mail)
    return SetStoreFeatureResponse(
        changed=result.changed,
        feature=_feature(result.after, (await addon_repo.prices()).get(feature)),
        charge_amount=charge.amount if charge else None,
    )


class AddonPriceRequest(BaseModel):
    """Precio al mes de una función como complemento. None la deja sin precio (no se vende)."""

    monthly_price: Decimal | None = Field(default=None, gt=0, le=100000, max_digits=12, decimal_places=2)
    reason: str = Field(min_length=3, max_length=500)


@router.put("/features/{feature}/price", response_model=FeatureCatalogItemResponse | dict)
async def set_addon_price(
    feature: str,
    dto: AddonPriceRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.PLANS_MANAGE)),
    addon_repo=Depends(get_addon_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """Vale desde el próximo cobro de cada tienda que lo tenga marcado; lo ya cobrado no cambia
    (los cargos guardan sus líneas)."""
    from src.domain.entities.features import CATALOG_BY_KEY

    if feature not in CATALOG_BY_KEY:
        raise HTTPException(status_code=404, detail="Esa función no existe")
    before = (await addon_repo.prices()).get(feature)
    await addon_repo.set_price(feature, dto.monthly_price, actor.email)
    if before != dto.monthly_price:
        await PlatformAuditor(platform_log).record(
            actor,
            PlatformAction.ADDON_PRICE_CHANGED,
            before={"feature": feature, "monthly_price": before},
            after={"feature": feature, "monthly_price": dto.monthly_price},
            reason=dto.reason,
        )
    return {"feature": feature, "monthly_price": dto.monthly_price, "changed": before != dto.monthly_price}


class PlatformPaymentResponse(BaseModel):
    id: UUID
    store_id: UUID
    store_name: str
    reference: str
    amount: Decimal
    currency: str
    months: int
    paid_at: datetime
    method: str | None = None
    status: str
    recorded_by_email: str
    internal_note: str | None = None


class PlatformPaymentListResponse(BaseModel):
    items: list[PlatformPaymentResponse]
    total_amount: Decimal
    confirmed_count: int
    voided_count: int
    # La lista muestra hasta PAYMENT_LIST_LIMIT; los totales son siempre del periodo completo.
    truncated: bool = False
    start: datetime
    end: datetime


PAYMENT_LIST_LIMIT = 500
PAYMENT_CSV_LIMIT = 20000
CSV_HEADER = ["Fecha", "Tienda", "Referencia", "Monto", "Moneda", "Meses", "Metodo", "Estado", "Registrado por", "Nota"]
METHOD_TEXT = {"qr": "QR", "transfer": "Transferencia", "cash": "Efectivo", "other": "Otro"}


def _csv_safe(value: str) -> str:
    # Evita que Excel ejecute fórmulas (=, +, -, @) que vengan en notas o referencias.
    return f"'{value}" if value[:1] in ("=", "+", "-", "@", "\t", "\r") else value


@router.get("/payments", response_model=PlatformPaymentListResponse)
async def list_payments(
    start: date | None = Query(default=None, alias="from"),
    end: date | None = Query(default=None, alias="to"),
    format: Literal["json", "csv"] = "json",
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    queries: PlatformQueries = Depends(get_platform_queries),
):
    """Pagos de todas las tiendas en el periodo (fechas de Bolivia, ambas incluidas).
    Por defecto el mes en curso. `format=csv` para contabilidad."""
    today = datetime.now(BILLING_TZ).date()
    start_day = start or today.replace(day=1)
    end_day = end or today
    if end_day < start_day:
        raise HTTPException(status_code=400, detail="La fecha final es anterior a la inicial")
    if (end_day - start_day).days > 400:
        raise HTTPException(status_code=400, detail="Elige un periodo de hasta 13 meses")
    window_start = datetime.combine(start_day, time.min, tzinfo=BILLING_TZ)
    window_end = datetime.combine(end_day + timedelta(days=1), time.min, tzinfo=BILLING_TZ)
    if format == "csv":
        rows = await queries.payment_list(window_start, window_end, limit=PAYMENT_CSV_LIMIT + 1)
        if len(rows) > PAYMENT_CSV_LIMIT:
            # Nunca un CSV incompleto para contabilidad.
            raise HTTPException(
                status_code=400,
                detail=f"Hay más de {PAYMENT_CSV_LIMIT:,} pagos en ese periodo: elige uno más corto".replace(",", "."),
            )
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(CSV_HEADER)
        for row in rows:
            p = row.payment
            writer.writerow(
                [
                    p.paid_at.astimezone(BILLING_TZ).strftime("%Y-%m-%d %H:%M"),
                    _csv_safe(row.store_name),
                    _csv_safe(p.reference),
                    f"{p.amount:.2f}",
                    p.currency,
                    p.months,
                    METHOD_TEXT.get(p.method or "", p.method or ""),
                    "Anulado" if p.status == "voided" else "Confirmado",
                    p.recorded_by_email,
                    _csv_safe(p.internal_note or ""),
                ]
            )
        filename = f"pagos-{start_day.isoformat()}-a-{end_day.isoformat()}.csv"
        # Con BOM para que Excel abra bien los acentos.
        return Response(
            content="\ufeff" + buffer.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={"content-disposition": f'attachment; filename="{filename}"'},
        )

    summary = await queries.payment_summary(window_start, window_end)
    rows = await queries.payment_list(window_start, window_end, limit=PAYMENT_LIST_LIMIT + 1)
    truncated = len(rows) > PAYMENT_LIST_LIMIT
    rows = rows[:PAYMENT_LIST_LIMIT]
    return PlatformPaymentListResponse(
        items=[
            PlatformPaymentResponse(
                id=r.payment.id,
                store_id=r.payment.store_id,
                store_name=r.store_name,
                reference=r.payment.reference,
                amount=r.payment.amount,
                currency=r.payment.currency,
                months=r.payment.months,
                paid_at=r.payment.paid_at,
                method=r.payment.method,
                status=r.payment.status,
                recorded_by_email=r.payment.recorded_by_email,
                internal_note=r.payment.internal_note,
            )
            for r in rows
        ],
        total_amount=summary.total_amount,
        confirmed_count=summary.confirmed_count,
        voided_count=summary.voided_count,
        truncated=truncated,
        start=window_start,
        end=window_end,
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
    alerts: PlatformAlerts = Depends(get_platform_alerts),
    charge_repo=Depends(get_billing_charge_repo),
):
    """Anula el ultimo pago de una tienda y la deja como estaba antes de ese pago."""
    payment = await payment_repo.get_by_id(payment_id)
    before = billing_snapshot(await store_repo.get_by_id(payment.store_id)) if payment else None
    result = await VoidPaymentUseCase(store_repo, audit_repo, payment_repo, charge_repo).execute(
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
    store = await store_repo.get_by_id(result.store_id)
    name = store.name if store else str(result.store_id)
    amount = f" · Bs {payment.amount:.2f}" if payment else ""
    await alerts.notify(actor, f"Pago anulado: {name}", [f"Referencia {result.reference}{amount}"], dto.reason)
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
    plan_repo: PlanRepository = Depends(get_plan_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    branch_repo: BranchRepository = Depends(get_branch_repo),
    addon_repo=Depends(get_addon_repo),
):
    items = await ListPaymentRequestsUseCase(
        request_repo, store_repo, payment_repo, plan_repo, promo_repo, branch_repo, addon_repo
    ).execute(status, limit)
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
    store_name: str | None = None
    before: dict | None = None
    after: dict | None = None
    reason: str | None = None
    # Desde dónde se hizo (para investigar una cuenta robada).
    ip: str | None = None
    user_agent: str | None = None


class PlatformAuditResponse(BaseModel):
    items: list[PlatformAuditEntryResponse]


@router.get("/audit", response_model=PlatformAuditResponse)
async def platform_audit(
    store_id: UUID | None = None,
    actor_id: UUID | None = None,
    action: str | None = Query(default=None, max_length=60),
    start: date | None = Query(default=None, alias="from"),
    end: date | None = Query(default=None, alias="to"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    actor: PlatformActor = Depends(require_platform_permission(P.AUDIT_READ)),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    queries: PlatformQueries = Depends(get_platform_queries),
):
    """Filtros por tienda, persona, tipo y fechas de Bolivia (ambas incluidas).
    IP y equipo del personal: solo para admin (mínimo privilegio, decisión de A0)."""
    sees_origin = actor.can(P.TEAM_MANAGE)
    if start and end and end < start:
        raise HTTPException(status_code=400, detail="La fecha final es anterior a la inicial")
    entries = await platform_log.list(
        store_id=store_id,
        actor_id=actor_id,
        action=action,
        start=datetime.combine(start, time.min, tzinfo=BILLING_TZ) if start else None,
        end=datetime.combine(end + timedelta(days=1), time.min, tzinfo=BILLING_TZ) if end else None,
        limit=limit,
        offset=offset,
    )
    names = await queries.store_names({e.store_id for e in entries if e.store_id})
    return PlatformAuditResponse(
        items=[
            PlatformAuditEntryResponse(
                id=e.id,
                created_at=e.created_at,
                actor_email=e.actor_email,
                action=e.action,
                store_id=e.store_id,
                store_name=names.get(e.store_id) if e.store_id else None,
                before=e.before,
                after=e.after,
                reason=e.reason,
                ip=e.ip if sees_origin else None,
                user_agent=e.user_agent if sees_origin else None,
            )
            for e in entries
        ]
    )


class PlatformAuditActorResponse(BaseModel):
    id: UUID
    email: str


@router.get("/audit/actors", response_model=list[PlatformAuditActorResponse])
async def platform_audit_actors(
    _actor: PlatformActor = Depends(require_platform_permission(P.AUDIT_READ)),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """Personas que aparecen en el registro, para el filtro."""
    return [PlatformAuditActorResponse(id=i, email=e) for i, e in await platform_log.actors()]


# --- Lecturas del panel (PLAN.md §6.1-§6.3) ----------------------------------------


class LastPaymentResponse(BaseModel):
    paid_at: datetime
    amount: Decimal
    months: int
    method: str | None = None


class StorePromotionResponse(BaseModel):
    id: UUID
    name: str
    monthly_price: Decimal
    ends_at: datetime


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
    # Precio vigente al mes: especial, promoción o el del plan (Planes v2 §3.4).
    monthly_amount: Decimal | None = None
    price_source: str = "plan"
    promotion: StorePromotionResponse | None = None
    plan_code: str = "standard"
    plan_name: str | None = None
    custom_price: Decimal | None = None
    owner_name: str | None = None
    owner_email: str | None = None
    phone: str | None = None
    last_payment: LastPaymentResponse | None = None
    open_request_at: datetime | None = None
    last_sale_at: datetime | None = None
    users: int = 0
    created_at: datetime | None = None


def _store_promotion(promotion) -> "StorePromotionResponse | None":
    if promotion is None:
        return None
    return StorePromotionResponse(
        id=promotion.id, name=promotion.name, monthly_price=promotion.monthly_price, ends_at=promotion.ends_at
    )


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
        price_source=summary.price_source,
        promotion=_store_promotion(summary.promotion),
        plan_code=store.plan_code,
        plan_name=summary.plan.name if summary.plan else None,
        custom_price=store.custom_price,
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


STATE_TEXT = {
    "blocked": "Bloqueada",
    "archived": "Archivada",
    "exempt": "Sin cobro",
    "read_only": "En consulta",
    "grace": "En gracia",
    "trial": "En prueba",
    "due_soon": "Vence pronto",
    "active": "Al día",
}
STORES_CSV_HEADER = [
    "Tienda", "Estado", "Plan", "Precio al mes (Bs)", "Vence", "Dueño", "Correo", "Teléfono",
    "NIT", "Razón social", "Último pago", "Monto último pago", "Última venta", "Creada",
]


def _day(value: datetime | None) -> str:
    return value.astimezone(BILLING_TZ).strftime("%Y-%m-%d") if value else ""


@router.get("/stores", response_model=StoreListResponse)
async def list_stores(
    q: str | None = Query(default=None, max_length=100),
    state: Literal["blocked", "archived", "exempt", "read_only", "grace", "trial", "due_soon", "active"] | None = None,
    requested: bool = False,
    plan: str | None = Query(default=None, max_length=40),
    feature: str | None = Query(default=None, max_length=40),
    inactive: bool = False,
    format: Literal["json", "csv"] = "json",
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    queries: PlatformQueries = Depends(get_platform_queries),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    feature_repo: StoreFeatureRepository = Depends(get_store_feature_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
):
    if feature and feature not in {f.key for f in FEATURE_CATALOG}:
        raise HTTPException(status_code=400, detail="Función desconocida")
    csv_wanted = format == "csv"
    items, total, counts = await ListPlatformStoresUseCase(queries, plan_repo, feature_repo, promo_repo).execute(
        q=q, state=state, requested=requested, plan=plan, feature=feature, inactive=inactive,
        # El CSV lleva todas las tiendas del filtro, sin paginar.
        limit=None if csv_wanted else limit, offset=0 if csv_wanted else offset,
    )
    if not csv_wanted:
        return StoreListResponse(items=[_list_item(s) for s in items], total=total, counts=counts)

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(STORES_CSV_HEADER)
    for summary in items:
        store, row = summary.store, summary.row
        owner = row.owners[0] if row.owners else None
        last = row.last_payment
        writer.writerow(
            [
                _csv_safe(store.name),
                STATE_TEXT.get(summary.state.value, summary.state.value),
                _csv_safe(summary.plan.name if summary.plan else store.plan_code),
                f"{summary.monthly_amount:.2f}" if summary.monthly_amount is not None else "",
                _day(store.next_billing_date or store.trial_expires_at),
                _csv_safe((owner.full_name or "") if owner else ""),
                _csv_safe(owner.email if owner else ""),
                _csv_safe(store.phone or ""),
                _csv_safe(store.billing_nit or ""),
                _csv_safe(store.billing_razon_social or ""),
                _day(last.paid_at if last else None),
                f"{last.amount:.2f}" if last else "",
                _day(row.last_sale_at),
                _day(row.created_at),
            ]
        )
    today = datetime.now(BILLING_TZ).date().isoformat()
    return Response(
        content="\ufeff" + buffer.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"content-disposition": f'attachment; filename="tiendas-{today}.csv"'},
    )


class OwnerResponse(BaseModel):
    full_name: str | None = None
    email: str


class StoreHealthResponse(BaseModel):
    products: int
    sales_30d: int
    users: int
    last_sale_at: datetime | None = None


class PriceLineResponse(BaseModel):
    kind: str
    concept: str
    quantity: int
    unit_price: Decimal
    amount: Decimal


class StoreDetailResponse(StoreListItemResponse):
    owners: list[OwnerResponse]
    billing_email: str | None = None
    billing_nit: str | None = None
    billing_razon_social: str | None = None
    billing_exempt_reason: str | None = None
    custom_price_reason: str | None = None
    read_only_since: datetime | None = None
    archive_at: datetime | None = None
    held_sales: int = 0
    health: StoreHealthResponse
    # Fase 5a (§14.12.3): el detalle del monto del mes y las sucursales activas.
    price_lines: list[PriceLineResponse] = []
    active_branches: int = 1


@router.get("/stores/{store_id}", response_model=StoreDetailResponse)
async def get_store(
    store_id: UUID,
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    queries: PlatformQueries = Depends(get_platform_queries),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
):
    """Ficha de la tienda: cobro, duenos y conteos. Sin datos del negocio."""
    detail = await GetPlatformStoreUseCase(queries, plan_repo, promo_repo).execute(store_id)
    store = detail.summary.store
    return StoreDetailResponse(
        **_list_item(detail.summary).model_dump(),
        owners=[OwnerResponse(full_name=o.full_name, email=o.email) for o in detail.summary.row.owners],
        billing_email=store.billing_email,
        billing_nit=store.billing_nit,
        billing_razon_social=store.billing_razon_social,
        custom_price_reason=store.custom_price_reason,
        billing_exempt_reason=store.billing_exempt_reason,
        read_only_since=store.access().since if store.access().level.value != "full" else None,
        archive_at=detail.archive_at,
        held_sales=detail.held_sales,
        health=StoreHealthResponse(**vars(detail.health)),
        price_lines=[
            PriceLineResponse(
                kind=line.kind, concept=line.concept, quantity=line.quantity, unit_price=line.unit_price, amount=line.amount
            )
            for line in detail.summary.price_lines
        ],
        active_branches=detail.summary.row.active_branches,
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


class StorePersonResponse(BaseModel):
    full_name: str | None = None
    email: str
    role: str
    is_active: bool
    last_login_at: datetime | None = None
    created_at: datetime | None = None


class StoreInvitationResponse(BaseModel):
    email: str
    role: str
    sent_at: datetime | None = None
    expires_at: datetime


class StorePeopleResponse(BaseModel):
    people: list[StorePersonResponse]
    invitations: list[StoreInvitationResponse]


@router.get("/stores/{store_id}/people", response_model=StorePeopleResponse)
async def store_people(
    store_id: UUID,
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    queries: PlatformQueries = Depends(get_platform_queries),
):
    """Pestaña Personas (§6.3): quiénes y con qué rol. Solo ver."""
    if not await queries.store_rows(store_id):
        raise HTTPException(status_code=404, detail="Tienda no encontrada")
    people, invitations = await queries.store_people(store_id)
    return StorePeopleResponse(
        people=[StorePersonResponse(**vars(p)) for p in people],
        invitations=[StoreInvitationResponse(**vars(i)) for i in invitations],
    )


class AccessLinkRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    reason: str = Field(min_length=3, max_length=500)


@router.post("/stores/{store_id}/people/access-link", status_code=204)
async def send_access_link(
    store_id: UUID,
    body: AccessLinkRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    queries: PlatformQueries = Depends(get_platform_queries),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """Quien perdió el acceso: le llega el enlace de "Olvidé mi contraseña" a su propio correo.

    Solo a personas de esa tienda; nadie del personal ve ni pone la contraseña.
    """
    email = body.email.strip().lower()
    people, _ = await queries.store_people(store_id)
    if not any(p.email.lower() == email for p in people):
        raise HTTPException(status_code=404, detail="Esa persona no es de esta tienda")
    enforce(
        password_reset_email_rate_limiter,
        email,
        "Ya se enviaron varios enlaces a esta persona. Intenta de nuevo en {wait}.",
        kind="platform_access_link",
        log_key=private_key(email),
    )
    await send_password_reset_email(email)
    await PlatformAuditor(platform_log).record(
        actor, PlatformAction.ACCESS_LINK_SENT, store_id=store_id, after={"email": email}, reason=body.reason.strip()
    )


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


class PaymentBreakdownResponse(BaseModel):
    promotion_name: str
    promo_months: int
    promo_price: Decimal
    regular_months: int
    regular_price: Decimal | None = None


class PaymentPreviewResponse(BaseModel):
    next_billing_date: datetime
    held_sales: int
    suggested_amount: Decimal | None = None
    currently: str
    # Con promoción: cuántos meses van a precio de promo y cuántos al normal.
    breakdown: PaymentBreakdownResponse | None = None
    # Fase 5b: lo de los meses solo, y el saldo de la cuenta (+ a favor, − debe). El sugerido
    # ya suma lo que debe y descuenta lo que tiene a favor.
    months_amount: Decimal | None = None
    balance: Decimal = Decimal("0.00")


@router.get("/stores/{store_id}/payment-preview", response_model=PaymentPreviewResponse)
async def payment_preview(
    store_id: UUID,
    months: int = Query(default=1, ge=1, le=12),
    paid_at: datetime | None = None,
    _actor: PlatformActor = Depends(require_platform_permission(P.PAYMENTS_RECORD)),
    store_repo: StoreRepository = Depends(get_store_repo),
    queries: PlatformQueries = Depends(get_platform_queries),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    charge_repo=Depends(get_billing_charge_repo),
):
    """Hasta cuando queda al dia y cuantas ventas en espera se aplican, antes de confirmar."""
    preview = await PreviewPaymentUseCase(store_repo, queries, plan_repo, promo_repo).execute(store_id, months, paid_at)
    ledger = await store_ledger(charge_repo, store_id)
    b = preview.breakdown
    return PaymentPreviewResponse(
        next_billing_date=preview.next_billing_date,
        held_sales=preview.held_sales,
        suggested_amount=suggested_with_balance(preview.suggested_amount, ledger),
        months_amount=preview.suggested_amount,
        balance=ledger.balance,
        currently=preview.currently,
        breakdown=(
            PaymentBreakdownResponse(
                promotion_name=b.promotion.name,
                promo_months=b.promo_months,
                promo_price=b.promo_price,
                regular_months=b.regular_months,
                regular_price=b.regular_price,
            )
            if b
            else None
        ),
    )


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
    stale_requests: int = 0
    due_soon: list[OverviewStoreResponse]
    archiving_soon: list[OverviewStoreResponse]
    expected_monthly: Decimal
    paying_stores: int
    collected_month: Decimal
    collected_month_count: int
    trials_ended_30d: int
    trials_converted_30d: int
    recent: list[OverviewActivityResponse]
    # Fase 5c: solicitudes de negocio, sucursales o funciones sin responder.
    open_store_requests: int = 0


@router.get("/overview", response_model=OverviewResponse)
async def overview(
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    queries: PlatformQueries = Depends(get_platform_queries),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    request_repo=Depends(get_store_request_repo),
):
    data = await PlatformOverviewUseCase(queries, platform_log, plan_repo, promo_repo).execute()
    open_store_requests = await request_repo.open_count_all()
    names: dict[UUID, str] = {}
    for entry in data.recent:
        if entry.store_id and entry.store_id not in names:
            store = await store_repo.get_by_id(entry.store_id)
            names[entry.store_id] = store.name if store else "—"
    return OverviewResponse(
        open_store_requests=open_store_requests,
        counts=data.counts,
        open_requests=data.open_requests,
        oldest_request_at=data.oldest_request_at,
        stale_requests=data.stale_requests,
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
    store_id: UUID, dto: BlockStoreRequest, blocked: bool, actor, store_repo, audit_repo, platform_log, alerts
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
    store = await store_repo.get_by_id(store_id)
    name = store.name if store else str(store_id)
    if blocked:
        await alerts.notify(actor, f"Tienda bloqueada: {name}", [f"Nadie de {name} puede entrar."], dto.reason)
    else:
        await alerts.notify(actor, f"Tienda desbloqueada: {name}", [f"{name} vuelve a entrar."], dto.reason)
    return {"ok": True}


# --- Dónde se guardan las fotos de la tienda: Cloudinary o Cloudflare R2. ---


class PhotoProviderResponse(BaseModel):
    # Lo elegido para la tienda; None = sigue el valor por defecto (PHOTO_PROVIDER_DEFAULT).
    chosen: Literal["cloudinary", "r2"] | None = None
    # A dónde van de verdad sus fotos nuevas (si R2 no está configurado, Cloudinary).
    effective: Literal["cloudinary", "r2"]
    default: Literal["cloudinary", "r2"]
    r2_enabled: bool


class SetPhotoProviderRequest(BaseModel):
    provider: Literal["cloudinary", "r2", "default"]
    reason: str = Field(min_length=3, max_length=500)


def _photo_provider_response(chosen: str | None, storages: PhotoStorages) -> PhotoProviderResponse:
    return PhotoProviderResponse(
        chosen=chosen,
        effective=storages.provider_for(chosen),
        default=settings.PHOTO_PROVIDER_DEFAULT,
        r2_enabled=storages.r2_enabled,
    )


@router.get("/stores/{store_id}/photo-provider", response_model=PhotoProviderResponse)
async def get_photo_provider(
    store_id: UUID,
    _actor: PlatformActor = Depends(require_platform_permission(P.STORES_READ)),
    store_repo: StoreRepository = Depends(get_store_repo),
    providers: PhotoProviderRepository = Depends(get_photo_provider_repo),
    storages: PhotoStorages = Depends(get_photo_storages),
):
    if not await store_repo.get_by_id(store_id):
        raise HTTPException(status_code=404, detail="Tienda no encontrada")
    return _photo_provider_response(await providers.get(store_id), storages)


@router.put("/stores/{store_id}/photo-provider", response_model=PhotoProviderResponse)
async def set_photo_provider(
    store_id: UUID,
    dto: SetPhotoProviderRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.FEATURES_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    providers: PhotoProviderRepository = Depends(get_photo_provider_repo),
    storages: PhotoStorages = Depends(get_photo_storages),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    """
    Solo cambia a dónde van las fotos NUEVAS. Las que ya tiene se siguen viendo donde están
    (para moverlas: scripts/move_store_photos.py).
    """
    if not await store_repo.get_by_id(store_id):
        raise HTTPException(status_code=404, detail="Tienda no encontrada")
    new = None if dto.provider == "default" else dto.provider
    if new == "r2" and not storages.r2_enabled:
        raise HTTPException(status_code=400, detail="R2 no está configurado en el servidor (faltan las variables R2_*).")
    before = await providers.get(store_id)
    if before != new:
        await providers.set(store_id, new)
        await PlatformAuditor(platform_log).record(
            actor,
            PlatformAction.PHOTO_PROVIDER_CHANGED,
            store_id=store_id,
            before={"photo_provider": before or "default"},
            after={"photo_provider": new or "default"},
            reason=dto.reason,
        )
    return _photo_provider_response(new, storages)


@router.post("/stores/{store_id}/block")
async def block_store(
    store_id: UUID,
    dto: BlockStoreRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.STORES_BLOCK)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),

    alerts: PlatformAlerts = Depends(get_platform_alerts),):
    """Nadie de la tienda puede entrar. Para fraude o abuso, no por falta de pago."""
    return await _set_blocked(store_id, dto, True, actor, store_repo, audit_repo, platform_log, alerts)


@router.post("/stores/{store_id}/unblock")
async def unblock_store(
    store_id: UUID,
    dto: BlockStoreRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.STORES_BLOCK)),
    store_repo: StoreRepository = Depends(get_store_repo),
    audit_repo: BillingAuditLogRepository = Depends(get_billing_audit_log_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),

    alerts: PlatformAlerts = Depends(get_platform_alerts),):
    return await _set_blocked(store_id, dto, False, actor, store_repo, audit_repo, platform_log, alerts)


# --- Equipo de plataforma (§5, §6.8). Solo admin. ---


class TeamMemberResponse(BaseModel):
    id: UUID
    email: str
    full_name: str | None = None
    role: str
    last_login_at: datetime | None = None
    is_me: bool = False


class TeamListResponse(BaseModel):
    items: list[TeamMemberResponse]


class AddTeamMemberRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    role: Literal["admin", "billing", "support"]
    reason: str = Field(min_length=3, max_length=500)


class ChangeTeamRoleRequest(BaseModel):
    role: Literal["admin", "billing", "support"]
    reason: str = Field(min_length=3, max_length=500)


class RemoveTeamMemberRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


def _member(user, actor: PlatformActor) -> TeamMemberResponse:
    return TeamMemberResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.platform_role,
        last_login_at=user.last_login_at,
        is_me=user.id == actor.id,
    )


ROLE_TEXT = {"admin": "Administrador", "billing": "Cobros", "support": "Soporte"}


def _team(user_repo: UserRepository, platform_log: PlatformAuditLogRepository) -> PlatformTeam:
    return PlatformTeam(user_repo, PlatformAuditor(platform_log))


@router.get("/team", response_model=TeamListResponse)
async def list_team(
    actor: PlatformActor = Depends(require_platform_permission(P.TEAM_MANAGE)),
    user_repo: UserRepository = Depends(get_user_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    return TeamListResponse(items=[_member(u, actor) for u in await _team(user_repo, platform_log).list()])


@router.post("/team", response_model=TeamMemberResponse, status_code=201)
async def add_team_member(
    body: AddTeamMemberRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.TEAM_MANAGE)),
    user_repo: UserRepository = Depends(get_user_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),

    alerts: PlatformAlerts = Depends(get_platform_alerts),):
    change = await _team(user_repo, platform_log).add(actor, body.email, body.role, body.reason)
    await alerts.notify(
        actor, f"{change.user.email} entra a Plataforma", [f"Rol: {ROLE_TEXT[change.after]}"], body.reason
    )
    change.user.platform_role = change.after
    return _member(change.user, actor)


@router.put("/team/{user_id}", response_model=TeamMemberResponse)
async def change_team_role(
    user_id: UUID,
    body: ChangeTeamRoleRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.TEAM_MANAGE)),
    user_repo: UserRepository = Depends(get_user_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),

    alerts: PlatformAlerts = Depends(get_platform_alerts),):
    change = await _team(user_repo, platform_log).change_role(actor, user_id, body.role, body.reason)
    await alerts.notify(
        actor,
        f"Rol de {change.user.email} cambiado",
        [f"Rol: {ROLE_TEXT.get(change.before, change.before)} → {ROLE_TEXT[change.after]}"],
        body.reason,
    )
    change.user.platform_role = change.after
    return _member(change.user, actor)


@router.post("/team/{user_id}/remove", status_code=204)
async def remove_team_member(
    user_id: UUID,
    body: RemoveTeamMemberRequest,
    actor: PlatformActor = Depends(require_platform_permission(P.TEAM_MANAGE)),
    user_repo: UserRepository = Depends(get_user_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),

    alerts: PlatformAlerts = Depends(get_platform_alerts),):
    change = await _team(user_repo, platform_log).remove(actor, user_id, body.reason)
    await alerts.notify(actor, f"{change.user.email} ya no entra a Plataforma", [], body.reason)
