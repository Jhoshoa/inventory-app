"""Cuenta de cobro de una tienda desde la plataforma (Fase 5b, plan de sucursales §14.12).

- `GET  /platform/stores/{id}/account`: saldo y cargos (cada uno con sus líneas y si está pagado).
- `GET  /platform/stores/{id}/plan-preview`: el cambio de plan con las tres opciones y el número
  exacto antes de confirmar.
- `GET  /platform/stores/{id}/charges/quote`: lo que daría un cargo (fijo o proporcional).
- `POST /platform/stores/{id}/charges`: un cargo a mano (con clave: un doble toque no crea dos).
- `POST /platform/charges/{id}/void`: anula un ajuste (los meses se anulan anulando su pago).
"""

from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, Field, computed_field

from src.application.use_cases.billing.account import (
    CreateChargeInput,
    CreateChargeUseCase,
    PriceQuoter,
    VoidChargeUseCase,
    preview_plan_change,
    quote_charge,
    store_ledger,
)
from src.application.use_cases.platform.audit import PlatformAction, PlatformAuditor
from src.domain.entities.billing_charge import Ledger, Proration
from src.domain.entities.plan import PriceLine
from src.domain.entities.platform_access import PlatformPermission as P
from src.infrastructure.database.repositories.branch_repository import BranchRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.platform_audit_log_repository import PlatformAuditLogRepository
from src.infrastructure.database.repositories.promotion_repository import PromotionRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation.dependencies import (
    get_email_sender,
    get_user_repo,
    get_billing_charge_repo,
    get_addon_repo,
    get_branch_repo,
    get_plan_repo,
    get_platform_audit_log_repo,
    get_promotion_repo,
    get_store_repo,
    require_platform_permission,
)

router = APIRouter(prefix="/platform", tags=["platform"])


class LineResponse(BaseModel):
    kind: str
    concept: str
    quantity: int
    unit_price: Decimal
    amount: Decimal


def lines_out(lines: tuple[PriceLine, ...]) -> list[LineResponse]:
    return [LineResponse(kind=ln.kind, concept=ln.concept, quantity=ln.quantity, unit_price=ln.unit_price, amount=ln.amount) for ln in lines]


class ChargeResponse(BaseModel):
    id: UUID
    kind: str
    concept: str
    amount: Decimal
    status: str
    paid: Decimal
    remaining: Decimal
    period_start: datetime | None = None
    period_end: datetime | None = None
    created_at: datetime
    created_by_email: str
    note: str | None = None
    void_reason: str | None = None
    lines: list[LineResponse]


class AccountResponse(BaseModel):
    """Saldo: + a favor, − debe. `charged` y `paid` cuentan solo desde la Fase 5b."""

    balance: Decimal
    charged: Decimal
    paid: Decimal
    owed: Decimal
    credit: Decimal
    charges: list[ChargeResponse]


def account_out(ledger: Ledger, voided: list) -> AccountResponse:
    items = [
        ChargeResponse(
            id=s.charge.id,
            kind=s.charge.kind,
            concept=s.charge.concept,
            amount=s.charge.amount,
            status="paid" if s.is_paid else ("partial" if s.paid > 0 else "pending"),
            paid=s.paid,
            remaining=s.remaining,
            period_start=s.charge.period_start,
            period_end=s.charge.period_end,
            created_at=s.charge.created_at,
            created_by_email=s.charge.created_by_email,
            note=s.charge.note,
            lines=lines_out(s.charge.lines),
        )
        for s in ledger.charges
    ] + [
        ChargeResponse(
            id=c.id,
            kind=c.kind,
            concept=c.concept,
            amount=c.amount,
            status="void",
            paid=Decimal("0.00"),
            remaining=Decimal("0.00"),
            period_start=c.period_start,
            period_end=c.period_end,
            created_at=c.created_at,
            created_by_email=c.created_by_email,
            note=c.note,
            void_reason=c.void_reason,
            lines=lines_out(c.lines),
        )
        for c in voided
    ]
    items.sort(key=lambda c: c.created_at, reverse=True)
    return AccountResponse(
        balance=ledger.balance, charged=ledger.charged, paid=ledger.paid, owed=ledger.owed, credit=ledger.credit, charges=items
    )


@router.get("/stores/{store_id}/account", response_model=AccountResponse)
async def store_account(
    store_id: UUID,
    _actor=Depends(require_platform_permission(P.STORES_READ)),
    charge_repo=Depends(get_billing_charge_repo),
):
    ledger = await store_ledger(charge_repo, store_id)
    voided = [c for c in await charge_repo.list_by_store(store_id, limit=500) if not c.is_active]
    return account_out(ledger, voided)


class ProrationResponse(BaseModel):
    monthly_difference: Decimal
    days_left: int
    period_days: int
    amount: Decimal
    period_start: date
    period_end: date
    explanation: str


def proration_out(p: Proration | None) -> ProrationResponse | None:
    if p is None:
        return None
    return ProrationResponse(
        monthly_difference=p.monthly_difference,
        days_left=p.days_left,
        period_days=p.period_days,
        amount=p.amount,
        period_start=p.period_start,
        period_end=p.period_end,
        explanation=p.explanation,
    )


class PlanPreviewResponse(BaseModel):
    current_amount: Decimal | None = None
    new_amount: Decimal | None = None
    current_lines: list[LineResponse]
    new_lines: list[LineResponse]
    next_billing_date: datetime | None = None
    proration: ProrationResponse | None = None
    prorate_blocked: str | None = None
    # Las funciones que el plan nuevo suma (lo que se activa en una prueba).
    trial_features: list[str]


@router.get("/stores/{store_id}/plan-preview", response_model=PlanPreviewResponse)
async def plan_preview(
    store_id: UUID,
    plan_code: str = Query(min_length=1, max_length=40),
    _actor=Depends(require_platform_permission(P.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    branch_repo: BranchRepository = Depends(get_branch_repo),
    addon_repo=Depends(get_addon_repo),
):
    store = await store_repo.get_by_id(store_id)
    if store is None:
        raise HTTPException(status_code=404, detail="Tienda no encontrada")
    quoter = PriceQuoter(plan_repo, promo_repo, branch_repo, addon_repo)
    preview = await preview_plan_change(store, plan_code, quoter, datetime.now(UTC))
    new, current = quoter.plan(plan_code), quoter.plan(store.plan_code)
    added = [k for k in (new.features if new else []) if k not in (current.features if current else [])]
    return PlanPreviewResponse(
        current_amount=preview.current_amount,
        new_amount=preview.new_amount,
        current_lines=lines_out(preview.current_lines),
        new_lines=lines_out(preview.new_lines),
        next_billing_date=preview.next_billing_date,
        proration=proration_out(preview.proration),
        prorate_blocked=preview.prorate_blocked,
        trial_features=added,
    )


class ChargeQuoteResponse(BaseModel):
    amount: Decimal
    proration: ProrationResponse | None = None


@router.get("/stores/{store_id}/charges/quote", response_model=ChargeQuoteResponse)
async def charge_quote(
    store_id: UUID,
    amount: Decimal | None = Query(default=None, gt=0, le=100000),
    monthly_amount: Decimal | None = Query(default=None, gt=0, le=100000),
    _actor=Depends(require_platform_permission(P.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    store = await store_repo.get_by_id(store_id)
    if store is None:
        raise HTTPException(status_code=404, detail="Tienda no encontrada")
    quote = quote_charge(store, amount, monthly_amount, datetime.now(UTC))
    return ChargeQuoteResponse(amount=quote.amount, proration=proration_out(quote.proration))


class CreateChargeRequest(BaseModel):
    concept: str = Field(min_length=3, max_length=120)
    amount: Decimal | None = Field(default=None, gt=0, le=100000, max_digits=12, decimal_places=2)
    monthly_amount: Decimal | None = Field(default=None, gt=0, le=100000, max_digits=12, decimal_places=2)
    reason: str = Field(min_length=3, max_length=500)
    idempotency_key: str = Field(min_length=8, max_length=64)


class CreateChargeResponse(BaseModel):
    created: bool
    charge: ChargeResponse


def _single(charge) -> ChargeResponse:
    return ChargeResponse(
        id=charge.id,
        kind=charge.kind,
        concept=charge.concept,
        amount=charge.amount,
        status=charge.status if charge.status == "void" else "pending",
        paid=Decimal("0.00"),
        remaining=charge.amount,
        period_start=charge.period_start,
        period_end=charge.period_end,
        created_at=charge.created_at,
        created_by_email=charge.created_by_email,
        note=charge.note,
        lines=lines_out(charge.lines),
    )


@router.post("/stores/{store_id}/charges", response_model=CreateChargeResponse, status_code=201)
async def create_charge(
    background: BackgroundTasks,
    store_id: UUID,
    dto: CreateChargeRequest,
    actor=Depends(require_platform_permission(P.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    charge_repo=Depends(get_billing_charge_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    user_repo=Depends(get_user_repo),
    email_sender=Depends(get_email_sender),
):
    charge, created = await CreateChargeUseCase(store_repo, charge_repo).execute(
        CreateChargeInput(
            store_id=store_id,
            concept=dto.concept,
            reason=dto.reason,
            by_email=actor.email,
            idempotency_key=dto.idempotency_key,
            amount=dto.amount,
            monthly_amount=dto.monthly_amount,
        )
    )
    if created:
        await PlatformAuditor(platform_log).record(
            actor,
            PlatformAction.CHARGE_CREATED,
            store_id=store_id,
            after={"charge_id": charge.id, "concept": charge.concept, "amount": charge.amount, "lines": [ln.concept for ln in charge.lines]},
            reason=dto.reason,
        )
        # Fase 5f: el dueño se entera (un doble toque no crea otro cargo ni otro correo).
        store = await store_repo.get_by_id(store_id)
        mail = charge_mail(store, await billing_recipients(store, user_repo), charge)
        background.add_task(AccountMailer(email_sender).send, mail)
    return CreateChargeResponse(created=created, charge=_single(charge))


class VoidChargeRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


@router.post("/charges/{charge_id}/void", response_model=ChargeResponse)
async def void_charge(
    charge_id: UUID,
    dto: VoidChargeRequest,
    actor=Depends(require_platform_permission(P.BILLING_MANAGE)),
    charge_repo=Depends(get_billing_charge_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
):
    charge = await VoidChargeUseCase(charge_repo).execute(charge_id, dto.reason)
    await PlatformAuditor(platform_log).record(
        actor,
        PlatformAction.CHARGE_VOIDED,
        store_id=charge.store_id,
        before={"charge_id": charge.id, "concept": charge.concept, "amount": charge.amount},
        reason=dto.reason,
    )
    voided = await charge_repo.get(charge_id)
    out = _single(voided)
    out.status = "void"
    out.void_reason = voided.void_reason
    return out


# --- Fase 5c: solicitudes y altas de negocios ----------------------------------------------

from src.application.use_cases.platform.store_requests import (  # noqa: E402
    CreateStoreForAccountInput,
    CreateStoreForAccountUseCase,
    DecideStoreRequestUseCase,
)
from src.domain.entities.store_request import DEFAULT_PAY_DAYS, MAX_PAY_DAYS, MAX_TRIAL_DAYS  # noqa: E402
from src.infrastructure.database.repositories.membership_repository import MembershipRepository  # noqa: E402
from src.infrastructure.database.repositories.user_repository import UserRepository  # noqa: E402
from src.presentation.dependencies import (  # noqa: E402
    get_membership_repo,
    get_store_request_repo,
)
from src.application.use_cases.platform.account_mail import (  # noqa: E402
    AccountMailer,
    billing_recipients,
    charge_mail,
    feature_name,
    new_store_mail,
    request_decided_mail,
)


class AccountStore(BaseModel):
    """Un negocio de la cuenta, para ver si ya tuvo prueba antes de dar otra."""

    store_id: UUID
    name: str
    plan_code: str
    subscription_status: str
    trial_expires_at: datetime | None = None
    had_trial: bool


class StoreRequestItem(BaseModel):
    id: UUID
    kind: str
    status: str
    user_id: UUID
    user_email: str
    store_id: UUID | None = None
    store_name_from: str | None = None
    store_name: str | None = None
    business_type: str | None = None
    city: str | None = None
    feature_key: str | None = None
    branches_wanted: int | None = None
    note: str | None = None
    decision_note: str | None = None
    decided_by_email: str | None = None
    decided_at: datetime | None = None
    created_store_id: UUID | None = None
    created_at: datetime
    # Los negocios que ya tiene esa cuenta (con sus pruebas).
    account_stores: list[AccountStore] = []

    @computed_field
    @property
    def feature_name(self) -> str | None:
        """El nombre del catálogo (Fase 5e): la web no repite la lista."""
        return feature_name(self.feature_key) if self.feature_key else None


async def _account_stores(user_id: UUID, membership_repo, store_repo, user_repo=None) -> list[AccountStore]:
    ids = {m.store_id for m in await membership_repo.list_for_user(user_id) if m.role == "owner"}
    if user_repo is not None:
        user = await user_repo.get_by_id(user_id)
        if user is not None and user.role == "owner":
            ids.add(user.store_id)
    out = []
    for store_id in ids:
        store = await store_repo.get_by_id(store_id)
        if store is None:
            continue
        out.append(
            AccountStore(
                store_id=store.id,
                name=store.name,
                plan_code=store.plan_code,
                subscription_status=store.subscription_status,
                trial_expires_at=store.trial_expires_at,
                had_trial=store.trial_expires_at is not None,
            )
        )
    out.sort(key=lambda s: s.name.lower())
    return out


class StoreRequestListResponse(BaseModel):
    items: list[StoreRequestItem]
    open_count: int


@router.get("/store-requests", response_model=StoreRequestListResponse)
async def list_store_requests(
    status: Literal["open", "approved", "rejected", "all"] = "open",
    _actor=Depends(require_platform_permission(P.STORES_READ)),
    request_repo=Depends(get_store_request_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
    user_repo: UserRepository = Depends(get_user_repo),
):
    requests = await request_repo.list_by_status(None if status == "all" else status)
    names: dict[UUID, str] = {}
    items = []
    for r in requests:
        if r.store_id and r.store_id not in names:
            store = await store_repo.get_by_id(r.store_id)
            names[r.store_id] = store.name if store else ""
        items.append(
            StoreRequestItem(
                **{k: getattr(r, k) for k in StoreRequestItem.model_fields if hasattr(r, k)},
                store_name_from=names.get(r.store_id) if r.store_id else None,
                account_stores=await _account_stores(r.user_id, membership_repo, store_repo, user_repo) if r.is_open else [],
            )
        )
    open_count = await request_repo.open_count_all()
    return StoreRequestListResponse(items=items, open_count=open_count)


class DecideRequest(BaseModel):
    approve: bool
    note: str = Field(min_length=3, max_length=500)


@router.post("/store-requests/{request_id}/decide", response_model=StoreRequestItem)
async def decide_store_request(
    background: BackgroundTasks,
    request_id: UUID,
    dto: DecideRequest,
    actor=Depends(require_platform_permission(P.BILLING_MANAGE)),
    request_repo=Depends(get_store_request_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    email_sender=Depends(get_email_sender),
):
    """Rechazar con motivo, o marcar aprobada una solicitud de sucursales o de función (después
    de hacer el cambio en la ficha). Un negocio nuevo se aprueba creándolo."""
    r = await DecideStoreRequestUseCase(request_repo).execute(request_id, approve=dto.approve, note=dto.note, by_email=actor.email)
    await PlatformAuditor(platform_log).record(
        actor,
        PlatformAction.STORE_REQUEST_DECIDED,
        store_id=r.store_id,
        after={"request_id": r.id, "kind": r.kind, "status": r.status},
        reason=dto.note,
    )
    # Fase 5e: el dueño se entera por correo (después de guardar; si falla, nada se deshace).
    asking = await store_repo.get_by_id(r.store_id) if r.store_id else None
    mail = request_decided_mail(r, r.status == "approved", dto.note, asking.name if asking else None)
    background.add_task(AccountMailer(email_sender).send, mail)
    return StoreRequestItem(**{k: getattr(r, k) for k in StoreRequestItem.model_fields if hasattr(r, k)})


@router.get("/accounts/stores", response_model=list[AccountStore])
async def account_stores(
    email: str = Query(min_length=3, max_length=255),
    _actor=Depends(require_platform_permission(P.STORES_CREATE)),
    user_repo: UserRepository = Depends(get_user_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    user = await user_repo.get_by_email(email.strip().lower())
    if user is None:
        raise HTTPException(status_code=404, detail="No hay una cuenta con ese correo")
    return await _account_stores(user.id, membership_repo, store_repo, user_repo)


class CreateStoreRequest(BaseModel):
    store_name: str = Field(min_length=3, max_length=120)
    plan_code: str = Field(min_length=1, max_length=40)
    request_id: UUID | None = None
    owner_email: str | None = Field(default=None, max_length=255)
    trial_days: int = Field(ge=0, le=MAX_TRIAL_DAYS)
    pay_days: int = Field(default=DEFAULT_PAY_DAYS, ge=1, le=MAX_PAY_DAYS)
    custom_price: Decimal | None = Field(default=None, ge=0, le=100000, max_digits=12, decimal_places=2)
    reason: str = Field(min_length=3, max_length=500)
    idempotency_key: str = Field(min_length=8, max_length=64)


class CreateStoreResponse(BaseModel):
    already_applied: bool
    store_id: UUID
    name: str
    owner_email: str
    subscription_status: str
    trial_expires_at: datetime | None = None
    pay_until: datetime | None = None


@router.post("/accounts/stores", response_model=CreateStoreResponse, status_code=201)
async def create_store_for_account(
    background: BackgroundTasks,
    dto: CreateStoreRequest,
    actor=Depends(require_platform_permission(P.STORES_CREATE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
    request_repo=Depends(get_store_request_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
    email_sender=Depends(get_email_sender),
):
    """Crea otro negocio para una cuenta: con su Principal, la membresía de dueño y su inicio de
    cobro (prueba de N días, o sin prueba con N días para pagar). Con la misma clave no crea dos."""
    if (dto.request_id is None) == (not dto.owner_email):
        raise HTTPException(status_code=400, detail="Indica la solicitud o el correo del dueño")
    created = await CreateStoreForAccountUseCase(store_repo, user_repo, membership_repo, request_repo, plan_repo).execute(
        CreateStoreForAccountInput(
            store_name=dto.store_name,
            plan_code=dto.plan_code,
            trial_days=dto.trial_days,
            reason=dto.reason,
            idempotency_key=dto.idempotency_key,
            by_email=actor.email,
            request_id=dto.request_id,
            owner_email=dto.owner_email,
            pay_days=dto.pay_days,
            custom_price=dto.custom_price,
        )
    )
    store = created.store
    if not created.already_applied:
        await PlatformAuditor(platform_log).record(
            actor,
            PlatformAction.STORE_CREATED,
            store_id=store.id,
            after={
                "name": store.name,
                "owner_email": created.owner_email,
                "plan_code": store.plan_code,
                "trial_days": dto.trial_days,
                "pay_days": None if dto.trial_days else dto.pay_days,
                "custom_price": dto.custom_price,
                "request_id": created.request_id,
            },
            reason=dto.reason,
        )
        # Fase 5e: un solo correo (también cierra la solicitud, si venía de una).
        background.add_task(AccountMailer(email_sender).send, new_store_mail(store, created.owner_email))
    return CreateStoreResponse(
        already_applied=created.already_applied,
        store_id=store.id,
        name=store.name,
        owner_email=created.owner_email,
        subscription_status=store.subscription_status,
        trial_expires_at=store.trial_expires_at if store.subscription_status == "trial" else None,
        pay_until=store.grace_ends_at if store.subscription_status == "past_due" else None,
    )
