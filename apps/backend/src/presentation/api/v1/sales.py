from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from src.application.dto.sale_dto import (
    CreateSaleDTO,
    SaleListResponseDTO,
    SaleResponseDTO,
    VoidSaleDTO,
)
from src.application.use_cases.sales.create_sale import (
    CreateSaleInput,
    CreateSaleUseCase,
    SaleItemInput,
)
from src.application.use_cases.sales.get_sale import GetSaleUseCase
from src.application.use_cases.sales.list_sales import ListSalesInput, ListSalesUseCase
from src.application.use_cases.sales.void_rights import VoidRights
from src.application.use_cases.sales.void_sale import VoidSaleInput, VoidSaleUseCase
from src.infrastructure.database.repositories.product_repository import (
    ProductRepository,
)
from src.infrastructure.database.repositories.sale_repository import SaleRepository
from src.infrastructure.database.repositories.store_business_day_repository import (
    StoreBusinessDayRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.presentation.branch_guard import require_branch_writable
from src.presentation.dependencies import (
    require_active_user,
    get_product_repo,
    get_sale_repo,
    get_store_business_day_repo,
    get_store_repo,
    get_void_rights,
    require_void_rights,
)

router = APIRouter(prefix="/sales", tags=["sales"])


@router.get("", response_model=SaleListResponseDTO)
async def list_sales(
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    status: str = Query(default="all"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: CurrentUserContext = Depends(require_active_user),
    repo: SaleRepository = Depends(get_sale_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    rights: VoidRights = Depends(get_void_rights),
):
    use_case = ListSalesUseCase(repo, store_repo)
    result = await use_case.execute(
        ListSalesInput(
            store_id=UUID(str(user.store_id)),
            from_date=from_date,
            to_date=to_date,
            status=status,
            limit=limit,
            offset=offset,
        )
    )
    for item in result.items:
        item.can_void = rights.can_void(item)
    return result


@router.post("", response_model=SaleResponseDTO, status_code=201, dependencies=[Depends(require_branch_writable)])
async def create_sale(
    dto: CreateSaleDTO,
    user: CurrentUserContext = Depends(require_active_user),
    sale_repo: SaleRepository = Depends(get_sale_repo),
    product_repo: ProductRepository = Depends(get_product_repo),
    business_day_repo: StoreBusinessDayRepository = Depends(get_store_business_day_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    use_case = CreateSaleUseCase(sale_repo, product_repo, business_day_repo, store_repo)
    items = [SaleItemInput(product_id=i.product_id, quantity=i.quantity) for i in dto.items]
    sale = await use_case.execute(CreateSaleInput(
        store_id=UUID(str(user.store_id)),
        user_id=UUID(str(user.id)),
        items=items,
        payment_method=dto.payment_method.value,
        device_id=dto.device_id,
        customer_name=dto.customer_name,
        discount_type=dto.discount_type.value if dto.discount_type else None,
        discount_value=dto.discount_value,
        discount_source_override=dto.discount_source_override.value if dto.discount_source_override else None,
    ))
    # Releer para devolver tambien el nombre de quien vendio.
    return await sale_repo.get_by_id(sale.store_id, sale.id) or sale


@router.get("/{sale_id}", response_model=SaleResponseDTO)
async def get_sale(
    sale_id: UUID,
    user: CurrentUserContext = Depends(require_active_user),
    repo: SaleRepository = Depends(get_sale_repo),
    rights: VoidRights = Depends(get_void_rights),
):
    sale = await GetSaleUseCase(repo).execute(UUID(str(user.store_id)), sale_id)
    return _with_void_flag(sale, rights)


@router.post("/{sale_id}/void", response_model=SaleResponseDTO)
async def void_sale(
    sale_id: UUID,
    dto: VoidSaleDTO,
    user: CurrentUserContext = Depends(require_active_user),
    rights: VoidRights = Depends(require_void_rights),
    sale_repo: SaleRepository = Depends(get_sale_repo),
    product_repo: ProductRepository = Depends(get_product_repo),
):
    voided = await VoidSaleUseCase(sale_repo, product_repo).execute(
        VoidSaleInput(
            store_id=UUID(str(user.store_id)),
            sale_id=sale_id,
            reason=dto.reason,
            user_id=UUID(str(user.id)),
            rights=rights,
        )
    )
    return _with_void_flag(voided, rights)


def _with_void_flag(sale, rights: VoidRights) -> SaleResponseDTO:
    """La venta con `can_void` para quien la mira: la web muestra el botón con esto."""
    response = SaleResponseDTO.model_validate(sale)
    response.can_void = rights.can_void(sale)
    return response
