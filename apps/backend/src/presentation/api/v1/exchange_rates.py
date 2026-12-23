from fastapi import APIRouter, Depends

from src.domain.entities.store_permissions import StorePermission
from src.application.dto.auth_dto import CurrentUserDTO
from src.application.dto.exchange_rate_dto import (
    ExchangeRateResponseDTO,
    ExchangeRateUpsertDTO,
)
from src.infrastructure.database.repositories.exchange_rate_repository import (
    ExchangeRateRepository,
)
from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.presentation.dependencies import (
    require_active_user,
    get_exchange_rate_repo,
    require_permission,
)

router = APIRouter(prefix="/exchange-rates", tags=["exchange-rates"])


@router.get("", response_model=list[ExchangeRateResponseDTO])
async def list_exchange_rates(
    user: CurrentUserContext = Depends(require_active_user),
    repo: ExchangeRateRepository = Depends(get_exchange_rate_repo),
):
    return await repo.list_latest()


@router.post("", response_model=ExchangeRateResponseDTO, status_code=201)
async def upsert_exchange_rate(
    dto: ExchangeRateUpsertDTO,
    user: CurrentUserDTO = Depends(require_permission(StorePermission.STORE_MANAGE)),
    repo: ExchangeRateRepository = Depends(get_exchange_rate_repo),
):
    return await repo.upsert(dto.date, dto.source, dto.buy_price, dto.sell_price)
