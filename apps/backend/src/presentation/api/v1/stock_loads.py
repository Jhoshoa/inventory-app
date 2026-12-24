"""Fase 4c: cargar el stock de la sucursal de la petición desde una planilla (§14.11).

`POST /stock-loads` con las filas ya leídas del CSV (`codigo,cantidad`): con `apply=false`
es la vista previa; con `apply=true` carga, pero solo si ninguna fila tiene error (todo o
nada). Solo con Multi-sucursal, para quien ajusta stock (dueño y encargado).
"""

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from src.application.exceptions import ConflictError, ForbiddenError
from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.application.use_cases.branches.store_feature import included_feature_active
from src.application.use_cases.stock_loads.load_branch_stock import (
    CODE_MAX,
    MAX_ROWS,
    LoadBranchStockUseCase,
    LoadRow,
)
from src.domain.entities.store_permissions import StorePermission
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.product_repository import ProductRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.infrastructure.database.repositories.stock_load_repository import StockLoadRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation.branch_guard import require_branch_writable
from src.presentation.dependencies import (
    get_db_session,
    get_plan_repo,
    get_product_repo,
    get_store_feature_repo,
    get_store_repo,
    require_permission,
)

router = APIRouter(prefix="/stock-loads", tags=["stock-loads"])

FEATURE = "multi_branch"
FEATURE_OFF = "Cargar stock por sucursal viene con Multi-sucursal. Escríbenos para activarlo."
NO_BRANCH = "Elige una sucursal para cargar su stock."


class LoadRowDTO(BaseModel):
    line: int = Field(ge=1, le=1_000_000)
    code: str = Field(default="", max_length=CODE_MAX * 2)
    # null = no era un número entero (el error sale en esa fila, no en toda la carga).
    quantity: int | None = Field(default=None, ge=-1_000_000_000, le=1_000_000_000)


class LoadRequestDTO(BaseModel):
    rows: list[LoadRowDTO] = Field(min_length=1, max_length=MAX_ROWS)
    apply: bool = False
    # La clave que dio la vista previa: con ella un reintento no suma dos veces.
    load_key: UUID | None = None
    # Sumar aunque el mismo contenido ya se cargó hace poco.
    confirm_repeat: bool = False


class CheckedRowDTO(BaseModel):
    line: int
    code: str
    quantity: int | None
    product_id: UUID | None = None
    product_name: str | None = None
    current: int | None = None
    error: str | None = None


class RepeatDTO(BaseModel):
    loaded_at: datetime
    units: int


class LoadResponseDTO(BaseModel):
    rows: list[CheckedRowDTO]
    errors: int
    units: int
    applied: bool
    load_key: UUID | None = None
    already_applied: bool = False
    repeat: RepeatDTO | None = None


async def require_stock_load(
    user: CurrentUserContext = Depends(require_permission(StorePermission.STOCK_ADJUST)),
    stores: StoreRepository = Depends(get_store_repo),
    plans: PlanRepository = Depends(get_plan_repo),
    features: StoreFeatureRepository = Depends(get_store_feature_repo),
) -> CurrentUserContext:
    if not await included_feature_active(stores, plans, features, UUID(str(user.store_id)), FEATURE):
        raise ForbiddenError(FEATURE_OFF)
    return user


@router.post("", response_model=LoadResponseDTO, dependencies=[Depends(require_branch_writable)])
async def load_branch_stock(
    dto: LoadRequestDTO,
    user: CurrentUserContext = Depends(require_stock_load),
    products: ProductRepository = Depends(get_product_repo),
    session: AsyncSession = Depends(get_db_session, scope="function"),
):
    if user.branch_id is None:
        raise ConflictError(NO_BRANCH)
    result = await LoadBranchStockUseCase(products, StockLoadRepository(session)).execute(
        UUID(str(user.store_id)),
        user.branch_id,
        [LoadRow(line=row.line, code=row.code, quantity=row.quantity) for row in dto.rows],
        apply=dto.apply,
        load_key=dto.load_key,
        confirm_repeat=dto.confirm_repeat,
        user_id=UUID(str(user.id)),
    )
    return LoadResponseDTO(
        rows=[CheckedRowDTO(**row.__dict__) for row in result.rows],
        errors=result.errors,
        units=result.units,
        applied=result.applied,
        load_key=result.load_key,
        already_applied=result.already_applied,
        repeat=RepeatDTO(loaded_at=result.repeat.created_at, units=result.repeat.units) if result.repeat else None,
    )
