from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends

from src.domain.entities.store_permissions import StorePermission
from src.application.dto.sync_dto import (
    SyncPullDTO,
    SyncPullResponseDTO,
    SyncPushDTO,
    SyncPushResponseDTO,
)
from src.application.use_cases.sync.sync_pull import SyncPullInput, SyncPullUseCase
from src.application.use_cases.sync.sync_push import SyncPushInput, SyncPushUseCase
from src.domain.entities.store_access import OfflineCutoff
from src.infrastructure.database.repositories.sync_repository import SyncRepository
from src.presentation.dependencies import get_sync_repo, require_active_user
from src.presentation.subscription_policy import allow_in_archived, allow_in_read_only

router = APIRouter(prefix="/sync", tags=["sync"])

# La próxima descarga empieza un poco antes de esta (Fase 1d): un cambio guardado por una
# transacción que empezó antes pero terminó durante la descarga tiene una hora anterior y
# se perdería. Repetir lo de los últimos 2 minutos no cambia nada en el equipo.
PULL_OVERLAP = timedelta(minutes=2)


# En consulta o archivada entra lo de antes del corte; las ventas posteriores
# quedan en espera en el servidor (PLAN.md §7). Nunca se pierde una venta.
@router.post("/push", response_model=SyncPushResponseDTO)
@allow_in_read_only
@allow_in_archived
async def sync_push(
    dto: SyncPushDTO,
    user=Depends(require_active_user),
    repo: SyncRepository = Depends(get_sync_repo),
):
    use_case = SyncPushUseCase(repo)
    server_time = datetime.now(timezone.utc)
    results = await use_case.execute(
        SyncPushInput(
            store_id=user.store_id,
            device_id=dto.device_id,
            changes=dto.changes,
            user_id=user.id,
            user_role=user.role,
            cutoff=None
            if user.access_level == "full"
            else OfflineCutoff(since=user.read_only_since, now=server_time),
            branch_id=user.branch_id,
        )
    )
    return SyncPushResponseDTO(results=results, server_time=server_time)


# Es POST pero solo lee: en modo consulta el celular sigue bajando el catalogo.
@router.post("/pull", response_model=SyncPullResponseDTO)
@allow_in_read_only
async def sync_pull(
    dto: SyncPullDTO,
    user=Depends(require_active_user),
    repo: SyncRepository = Depends(get_sync_repo),
):
    use_case = SyncPullUseCase(repo)
    started_at = datetime.now(timezone.utc)
    changes = await use_case.execute(
        SyncPullInput(
            store_id=user.store_id,
            device_id=dto.device_id,
            since=dto.since,
            # El costo es solo del dueno.
            include_cost=user.can(StorePermission.CATALOG_VIEW_COST),
            branch_id=user.branch_id,
            entities=frozenset(entity.value for entity in dto.entities) if dto.entities else None,
        )
    )
    # Nunca antes de lo que pidió el equipo (no retrocede si el reloj del servidor salta).
    since = dto.since if dto.since.tzinfo else dto.since.replace(tzinfo=timezone.utc)
    next_since = max(started_at - PULL_OVERLAP, since)
    return SyncPullResponseDTO(changes=changes, server_time=next_since)
