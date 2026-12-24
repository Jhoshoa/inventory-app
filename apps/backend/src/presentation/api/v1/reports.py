from datetime import date, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from src.domain.entities.store_permissions import StorePermission
from src.application.dto.report_dto import SalesReportDTO
from src.application.exceptions import SubscriptionAccessError
from src.application.use_cases.reports.get_sales_report import (
    GetSalesReportInput,
    GetSalesReportUseCase,
)
from src.config.settings import settings
from src.infrastructure.database.repositories.sale_repository import SaleRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.presentation.api.v1.branch_reads import BranchReads, branch_reads
from src.presentation.dependencies import (
    require_active_user,
    get_sale_repo,
    get_store_repo,
)

router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("/sales", response_model=SalesReportDTO)
async def get_sales_report(
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    legacy_from: datetime | None = Query(default=None, alias="from"),
    legacy_to: datetime | None = Query(default=None, alias="to"),
    user: CurrentUserContext = Depends(require_active_user),
    sale_repo: SaleRepository = Depends(get_sale_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    reads: BranchReads = Depends(branch_reads),
):
    _ensure_range_allowed(user, from_date or _as_date(legacy_from), to_date or _as_date(legacy_to))
    return await GetSalesReportUseCase(sale_repo, store_repo).execute(
        GetSalesReportInput(
            store_id=UUID(str(user.store_id)),
            from_date=from_date,
            to_date=to_date,
            legacy_from=legacy_from,
            legacy_to=legacy_to,
            by_branch=reads.consolidated,
        )
    )


def _as_date(value: datetime | None) -> date | None:
    return value.date() if value is not None else None


def _ensure_range_allowed(user: CurrentUserContext, start: date | None, end: date | None) -> None:
    """En modo consulta los rangos largos se cortan: recorren muchas ventas."""
    if user.access_level == "full" or start is None or end is None:
        return
    if (end - start).days > settings.READ_ONLY_MAX_REPORT_DAYS:
        raise SubscriptionAccessError(access_level=user.access_level, can_pay=user.can(StorePermission.BILLING_MANAGE))
