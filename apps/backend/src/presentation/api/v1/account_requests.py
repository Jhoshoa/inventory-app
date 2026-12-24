"""El dueño pide otro negocio, más sucursales o una función, y ve todos sus negocios
(Fase 5c, plan de sucursales §14.12.6 y §14.12.7).

- `POST /billing/requests` y `GET /billing/requests`: sus solicitudes y en qué quedaron.
- `GET /billing/my-stores`: "Mi cuenta": cada negocio del que es dueño con su plan, su próximo
  cobro y su saldo, y el total al mes.

No hay ruta para crear un negocio: eso lo hace la plataforma.
"""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends
from pydantic import BaseModel, Field, computed_field

from src.application.use_cases.billing.account import PriceQuoter, store_ledger
from src.application.use_cases.platform.store_requests import CreateStoreRequestUseCase, NewRequestInput
from src.application.use_cases.platform.account_mail import AccountMailer, feature_name, new_request_staff_mail, staff_recipients
from src.domain.entities.features import CATALOG
from src.domain.entities.store_permissions import StorePermission
from src.domain.entities.store_request import StoreRequest
from src.infrastructure.database.repositories.branch_repository import BranchRepository
from src.infrastructure.database.repositories.membership_repository import MembershipRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.promotion_repository import PromotionRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation.dependencies import (
    get_billing_charge_repo,
    get_addon_repo,
    get_email_sender,
    get_user_repo,
    get_branch_repo,
    get_membership_repo,
    get_plan_repo,
    get_promotion_repo,
    get_store_repo,
    get_store_request_repo,
    require_permission,
)
from src.presentation.subscription_policy import allow_in_archived

router = APIRouter(prefix="/billing", tags=["billing"])


class StoreRequestCreate(BaseModel):
    kind: Literal["new_store", "more_branches", "feature"]
    store_name: str | None = Field(default=None, max_length=120)
    business_type: str | None = Field(default=None, max_length=80)
    city: str | None = Field(default=None, max_length=80)
    feature_key: str | None = Field(default=None, max_length=40)
    branches_wanted: int | None = Field(default=None, ge=1, le=50)
    note: str | None = Field(default=None, max_length=500)


class OwnerStoreRequest(BaseModel):
    """Lo que ve el dueño: sin el correo de quien respondió."""

    id: UUID
    kind: str
    status: str
    store_name: str | None = None
    feature_key: str | None = None
    branches_wanted: int | None = None
    note: str | None = None
    decision_note: str | None = None
    created_at: datetime
    decided_at: datetime | None = None

    @computed_field
    @property
    def feature_name(self) -> str | None:
        """El nombre del catálogo (Fase 5e): la web no repite la lista."""
        return feature_name(self.feature_key) if self.feature_key else None


def _owner_view(r: StoreRequest) -> OwnerStoreRequest:
    return OwnerStoreRequest(
        id=r.id,
        kind=r.kind,
        status=r.status,
        store_name=r.store_name,
        feature_key=r.feature_key,
        branches_wanted=r.branches_wanted,
        note=r.note,
        decision_note=r.decision_note,
        created_at=r.created_at,
        decided_at=r.decided_at,
    )


@router.post("/requests", response_model=OwnerStoreRequest, status_code=201)
async def create_request(
    background: BackgroundTasks,
    dto: StoreRequestCreate,
    user=Depends(require_permission(StorePermission.BILLING_MANAGE)),
    request_repo=Depends(get_store_request_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    user_repo=Depends(get_user_repo),
    email_sender=Depends(get_email_sender),
):
    request = await CreateStoreRequestUseCase(request_repo).execute(
        NewRequestInput(
            store_id=user.store_id,
            user_id=user.id,
            user_email=user.email,
            kind=dto.kind,
            store_name=dto.store_name,
            business_type=dto.business_type,
            city=dto.city,
            feature_key=dto.feature_key,
            branches_wanted=dto.branches_wanted,
            note=dto.note,
        )
    )
    # Fase 5f: aviso al equipo que responde (después de guardar; si falla, la solicitud queda igual).
    store = await store_repo.get_by_id(user.store_id) if user.store_id else None
    recipients = await staff_recipients(user_repo)
    mail = new_request_staff_mail(request, recipients, store.name if store else None)
    background.add_task(AccountMailer(email_sender).send, mail)
    return _owner_view(request)


class FeatureOption(BaseModel):
    key: str
    name: str
    description: str


@router.get("/feature-options", response_model=list[FeatureOption])
async def feature_options(_user=Depends(require_permission(StorePermission.BILLING_MANAGE))):
    """Las funciones que se pueden pedir, con su nombre (Fase 5e): el catálogo es la única lista."""
    return [FeatureOption(key=f.key, name=f.name, description=f.description) for f in CATALOG]


@router.get("/requests", response_model=list[OwnerStoreRequest])
@allow_in_archived
async def my_requests(
    user=Depends(require_permission(StorePermission.BILLING_MANAGE)),
    request_repo=Depends(get_store_request_repo),
):
    return [_owner_view(r) for r in await request_repo.list_for_user(user.id)]


class MyStore(BaseModel):
    store_id: UUID
    name: str
    current: bool
    plan_name: str | None = None
    monthly_amount: Decimal | None = None
    billing_exempt: bool
    subscription_status: str
    access_level: str
    next_billing_date: datetime | None = None
    trial_expires_at: datetime | None = None
    balance: Decimal


class MyStoresResponse(BaseModel):
    stores: list[MyStore]
    monthly_total: Decimal
    balance_total: Decimal


@router.get("/my-stores", response_model=MyStoresResponse)
@allow_in_archived
async def my_stores(
    user=Depends(require_permission(StorePermission.BILLING_MANAGE)),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    promo_repo: PromotionRepository = Depends(get_promotion_repo),
    branch_repo: BranchRepository = Depends(get_branch_repo),
    charge_repo=Depends(get_billing_charge_repo),
    addon_repo=Depends(get_addon_repo),
):
    """Cada negocio se cobra por separado (D-B6); aquí se ven juntos."""
    now = datetime.now(UTC)
    quoter = PriceQuoter(plan_repo, promo_repo, branch_repo, addon_repo)
    store_ids = {m.store_id for m in await membership_repo.list_for_user(user.id) if m.role == "owner" and m.is_active}
    store_ids.add(user.store_id)
    items: list[MyStore] = []
    for store_id in store_ids:
        store = await store_repo.get_by_id(store_id)
        if store is None:
            continue
        quote = await quoter.quote(store, now)
        plan = quoter.plan(store.plan_code)
        ledger = await store_ledger(charge_repo, store.id)
        items.append(
            MyStore(
                store_id=store.id,
                name=store.name,
                current=store.id == user.store_id,
                plan_name=plan.name if plan else None,
                monthly_amount=None if store.billing_exempt or quote is None else quote.amount,
                billing_exempt=store.billing_exempt,
                subscription_status=store.subscription_status,
                access_level=store.access(now).level.value,
                next_billing_date=store.next_billing_date,
                trial_expires_at=store.trial_expires_at,
                balance=ledger.balance,
            )
        )
    items.sort(key=lambda s: (not s.current, s.name.lower()))
    return MyStoresResponse(
        stores=items,
        monthly_total=sum((s.monthly_amount or Decimal("0") for s in items), Decimal("0.00")),
        balance_total=sum((s.balance for s in items), Decimal("0.00")),
    )
