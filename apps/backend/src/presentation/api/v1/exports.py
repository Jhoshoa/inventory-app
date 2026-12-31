from datetime import date, datetime

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response

from src.application.use_cases.date_ranges import local_day_bounds
from src.domain.entities.store_permissions import StorePermission
from src.application.use_cases.exports.export_cash_movements_csv import (
    ExportCashMovementsCsvUseCase,
)
from src.application.use_cases.exports.export_products_csv import (
    ExportProductsCsvUseCase,
)
from src.application.use_cases.exports.export_sales_csv import ExportSalesCsvUseCase
from src.application.use_cases.exports.export_stock_movements_csv import (
    ExportStockMovementsCsvUseCase,
)
from src.infrastructure.database.repositories.cash_movement_repository import (
    CashMovementRepository,
)
from src.infrastructure.database.repositories.product_repository import (
    ProductRepository,
)
from src.infrastructure.database.repositories.sale_repository import SaleRepository
from src.infrastructure.database.repositories.stock_movement_repository import (
    StockMovementRepository,
)
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    restricted_export_rate_limiter,
)
from src.presentation.api.v1.branch_reads import BranchReads, branch_reads
from src.presentation.dependencies import (
    get_cash_movement_repo,
    get_product_repo,
    get_sale_repo,
    get_stock_movement_repo,
    get_store_repo,
    require_permission,
)
from src.presentation.subscription_policy import allow_in_archived
from src.presentation.rate_limiting import enforce

router = APIRouter(prefix="/exports", tags=["exports"])


async def restricted_export_quota(request: Request, user=Depends(require_permission(StorePermission.REPORTS_VIEW))):
    """Exportar es un derecho del dueno aunque no este al dia (sus datos son suyos),
    pero en consulta o archivada se limita por tipo y por dia: cada exportacion
    recorre toda la tienda. El contador es por proceso (aprox. con varios workers).
    """
    if user.access_level != "full":
        key = f"{user.store_id}:{request.url.path}"
        enforce(
            restricted_export_rate_limiter,
            key,
            "Ya exportaste este archivo hoy. Podrás volver a hacerlo en {wait} o al renovar tu plan.",
            kind="restricted_export",
        )
    return user


def _csv_response(content: str, filename: str) -> Response:
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/products.csv")
@allow_in_archived
async def export_products_csv(
    user=Depends(restricted_export_quota),
    repo: ProductRepository = Depends(get_product_repo),
):
    content = await ExportProductsCsvUseCase(repo).execute(user.store_id)
    return _csv_response(content, "products.csv")


@router.get("/sales.csv")
@allow_in_archived
async def export_sales_csv(
    from_date: datetime | None = Query(default=None, alias="from"),
    to_date: datetime | None = Query(default=None, alias="to"),
    from_business_date: date | None = Query(default=None, alias="from_date"),
    to_business_date: date | None = Query(default=None, alias="to_date"),
    user=Depends(restricted_export_quota),
    repo: SaleRepository = Depends(get_sale_repo),
    reads: BranchReads = Depends(branch_reads),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    from_date, to_date = await _resolve_export_range(
        store_repo, user.store_id, from_date, to_date, from_business_date, to_business_date
    )
    content = await ExportSalesCsvUseCase(repo).execute(user.store_id, from_date, to_date, reads.names)
    return _csv_response(content, "sales.csv")


@router.get("/stock-movements.csv")
@allow_in_archived
async def export_stock_movements_csv(
    from_date: datetime | None = Query(default=None, alias="from"),
    to_date: datetime | None = Query(default=None, alias="to"),
    from_business_date: date | None = Query(default=None, alias="from_date"),
    to_business_date: date | None = Query(default=None, alias="to_date"),
    user=Depends(restricted_export_quota),
    repo: StockMovementRepository = Depends(get_stock_movement_repo),
    reads: BranchReads = Depends(branch_reads),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    from_date, to_date = await _resolve_export_range(
        store_repo, user.store_id, from_date, to_date, from_business_date, to_business_date
    )
    content = await ExportStockMovementsCsvUseCase(repo).execute(user.store_id, from_date, to_date, reads.names)
    return _csv_response(content, "stock-movements.csv")


@router.get("/cash-movements.csv")
@allow_in_archived
async def export_cash_movements_csv(
    from_date: datetime | None = Query(default=None, alias="from"),
    to_date: datetime | None = Query(default=None, alias="to"),
    from_business_date: date | None = Query(default=None, alias="from_date"),
    to_business_date: date | None = Query(default=None, alias="to_date"),
    movement_type: str | None = Query(default=None, alias="type", max_length=30),
    user=Depends(restricted_export_quota),
    repo: CashMovementRepository = Depends(get_cash_movement_repo),
    reads: BranchReads = Depends(branch_reads),
    store_repo: StoreRepository = Depends(get_store_repo),
):
    from_date, to_date = await _resolve_export_range(
        store_repo, user.store_id, from_date, to_date, from_business_date, to_business_date
    )
    content = await ExportCashMovementsCsvUseCase(repo).execute(
        user.store_id, from_date, to_date, movement_type, branch_names=reads.names
    )
    return _csv_response(content, "cash-movements.csv")


async def _resolve_export_range(
    store_repo: StoreRepository,
    store_id,
    from_datetime: datetime | None,
    to_datetime: datetime | None,
    from_date: date | None,
    to_date: date | None,
) -> tuple[datetime | None, datetime | None]:
    if from_date is None and to_date is None:
        return from_datetime, to_datetime

    start_date = from_date or to_date
    end_date = to_date or from_date
    if start_date is None or end_date is None:
        return from_datetime, to_datetime

    # Los dias son los de la tienda (su zona horaria), como en Reportes: una venta a las
    # 21:00 en La Paz (01:00 UTC del dia siguiente) es del dia que se vendio.
    store = await store_repo.get_by_id(store_id)
    return local_day_bounds(start_date, end_date, store.timezone if store else None)
