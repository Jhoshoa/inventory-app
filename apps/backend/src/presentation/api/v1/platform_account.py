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

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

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
    get_billing_charge_repo,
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
):
    store = await store_repo.get_by_id(store_id)
    if store is None:
        raise HTTPException(status_code=404, detail="Tienda no encontrada")
    quoter = PriceQuoter(plan_repo, promo_repo, branch_repo)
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
    store_id: UUID,
    dto: CreateChargeRequest,
    actor=Depends(require_platform_permission(P.BILLING_MANAGE)),
    store_repo: StoreRepository = Depends(get_store_repo),
    charge_repo=Depends(get_billing_charge_repo),
    platform_log: PlatformAuditLogRepository = Depends(get_platform_audit_log_repo),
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
