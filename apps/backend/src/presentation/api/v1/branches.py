"""Sucursales del negocio (plan de sucursales §6.4 y §11, Fase 3b).

`GET /branches`: las sucursales donde puede trabajar la persona (el dueño: todas, también
las desactivadas, con cómo van hoy). Crear, editar, desactivar y activar: solo el dueño
(`store.manage`); crear y activar piden la función Multi-sucursal (la API rechaza, no solo
la pantalla).
"""

import logging
from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.application.use_cases.branches.manage_branches import BranchInput, ManageBranchesUseCase
from src.application.use_cases.branches.store_feature import (
    MULTI_BRANCH,
    included_feature_active,
    manager_role_allowed,
    store_feature,
)
from src.application.use_cases.store_day._business_date import local_business_date
from src.domain.entities.branch import Branch, BranchToday
from src.domain.entities.features import FeatureState
from src.domain.entities.store_permissions import StorePermission
from src.infrastructure.database.repositories.branch_repository import BranchRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.infrastructure.database.repositories.stock_transfer_repository import StockTransferRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation.dependencies import (
    get_branch_repo,
    get_plan_repo,
    get_store_feature_repo,
    get_stock_transfer_repo,
    get_store_repo,
    require_active_user,
    require_permission,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/branches", tags=["branches"])


class BranchTodayDTO(BaseModel):
    day_open: bool
    sales_total: str
    sales_count: int
    people: int


class BranchDTO(BaseModel):
    id: UUID
    name: str
    is_primary: bool
    is_active: bool
    address: str | None = None
    phone: str | None = None
    created_at: datetime
    # Solo para el dueño (lista de Configuración).
    today: BranchTodayDTO | None = None


class MultiBranchDTO(BaseModel):
    active: bool
    limit: int | None = None


class BranchListDTO(BaseModel):
    items: list[BranchDTO]
    multi_branch: MultiBranchDTO
    can_manage: bool
    # Fase 3c: el rol Encargado se puede elegir (Multi-sucursal o su función).
    manager_role: bool = False
    # Fase 3d: el dueño puede ver Reportes de todas las sucursales juntas.
    consolidated_reports: bool = False


class BranchStockDTO(BaseModel):
    branch_id: UUID
    name: str
    is_primary: bool
    quantity: int
    min_stock: int
    # Fase 4b: lo que viene en camino a esta sucursal (transferencias enviadas).
    in_transit: int = 0


class ProductBranchStockDTO(BaseModel):
    items: list[BranchStockDTO]


class BranchWriteDTO(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    address: str | None = Field(default=None, max_length=500)
    phone: str | None = Field(default=None, max_length=50)


def _dto(branch: Branch, today: BranchToday | None = None) -> BranchDTO:
    return BranchDTO(
        id=branch.id,
        name=branch.name,
        is_primary=branch.is_primary,
        is_active=branch.is_active,
        address=branch.address,
        phone=branch.phone,
        created_at=branch.created_at,
        today=BranchTodayDTO(**today.__dict__) if today is not None else None,
    )


async def _feature(user: CurrentUserContext, stores, plans, features) -> FeatureState:
    return await store_feature(stores, plans, features, user.store_id, MULTI_BRANCH)


@router.get("", response_model=BranchListDTO)
async def list_branches(
    user: CurrentUserContext = Depends(require_active_user),
    repo: BranchRepository = Depends(get_branch_repo),
    stores: StoreRepository = Depends(get_store_repo),
    plans: PlanRepository = Depends(get_plan_repo),
    features: StoreFeatureRepository = Depends(get_store_feature_repo),
):
    branches = await repo.list_by_store(user.store_id)
    feature = await _feature(user, stores, plans, features)
    can_manage = user.can(StorePermission.STORE_MANAGE)
    if not can_manage:
        allowed = user.branch_ids
        branches = [b for b in branches if b.is_active and (allowed is None or b.id in allowed)]
        return BranchListDTO(
            items=[_dto(b) for b in branches],
            multi_branch=MultiBranchDTO(active=feature.active, limit=feature.limit),
            can_manage=False,
        )
    store = await stores.get_by_id(user.store_id)
    today = await repo.today(user.store_id, local_business_date(store.timezone if store else None))
    return BranchListDTO(
        items=[_dto(b, today.get(b.id, BranchToday())) for b in branches],
        multi_branch=MultiBranchDTO(active=feature.active, limit=feature.limit),
        can_manage=True,
        manager_role=await manager_role_allowed(stores, plans, features, user.store_id),
        consolidated_reports=await included_feature_active(stores, plans, features, user.store_id, "consolidated_reports"),
    )


@router.get("/stock/{product_id}", response_model=ProductBranchStockDTO)
async def product_stock_by_branch(
    product_id: UUID,
    user: CurrentUserContext = Depends(require_permission(StorePermission.STORE_MANAGE)),
    repo: BranchRepository = Depends(get_branch_repo),
    transfers: StockTransferRepository = Depends(get_stock_transfer_repo),
):
    """Cuánto hay del producto en cada sucursal activa (Fase 3d) y cuánto viene en camino
    (Fase 4b): solo el dueño, que ve todas; el detalle del producto lo muestra con 2 o más."""
    rows = await repo.product_stock(user.store_id, product_id)
    if rows is None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    coming = await transfers.in_transit_by_branch(user.store_id, product_id)
    return ProductBranchStockDTO(
        items=[
            BranchStockDTO(
                branch_id=b.id, name=b.name, is_primary=b.is_primary, quantity=q, min_stock=m, in_transit=coming.get(b.id, 0)
            )
            for b, q, m in rows
        ]
    )


@router.post("", response_model=BranchDTO, status_code=201)
async def create_branch(
    body: BranchWriteDTO,
    user: CurrentUserContext = Depends(require_permission(StorePermission.STORE_MANAGE)),
    repo: BranchRepository = Depends(get_branch_repo),
    stores: StoreRepository = Depends(get_store_repo),
    plans: PlanRepository = Depends(get_plan_repo),
    features: StoreFeatureRepository = Depends(get_store_feature_repo),
):
    feature = await _feature(user, stores, plans, features)
    branch = await ManageBranchesUseCase(repo).create(user.store_id, BranchInput(**body.model_dump()), feature)
    logger.info("branch.created store=%s branch=%s by=%s", user.store_id, branch.id, user.id)
    return _dto(branch)


@router.patch("/{branch_id}", response_model=BranchDTO)
async def update_branch(
    branch_id: UUID,
    body: BranchWriteDTO,
    user: CurrentUserContext = Depends(require_permission(StorePermission.STORE_MANAGE)),
    repo: BranchRepository = Depends(get_branch_repo),
):
    return _dto(await ManageBranchesUseCase(repo).update(user.store_id, branch_id, BranchInput(**body.model_dump())))


@router.post("/{branch_id}/deactivate", response_model=BranchDTO)
async def deactivate_branch(
    branch_id: UUID,
    user: CurrentUserContext = Depends(require_permission(StorePermission.STORE_MANAGE)),
    repo: BranchRepository = Depends(get_branch_repo),
):
    branch = await ManageBranchesUseCase(repo).deactivate(user.store_id, branch_id)
    logger.info("branch.deactivated store=%s branch=%s by=%s", user.store_id, branch.id, user.id)
    return _dto(branch)


@router.post("/{branch_id}/activate", response_model=BranchDTO)
async def activate_branch(
    branch_id: UUID,
    user: CurrentUserContext = Depends(require_permission(StorePermission.STORE_MANAGE)),
    repo: BranchRepository = Depends(get_branch_repo),
    stores: StoreRepository = Depends(get_store_repo),
    plans: PlanRepository = Depends(get_plan_repo),
    features: StoreFeatureRepository = Depends(get_store_feature_repo),
):
    feature = await _feature(user, stores, plans, features)
    branch = await ManageBranchesUseCase(repo).activate(user.store_id, branch_id, feature)
    logger.info("branch.activated store=%s branch=%s by=%s", user.store_id, branch.id, user.id)
    return _dto(branch)
