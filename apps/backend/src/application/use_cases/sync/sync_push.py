from dataclasses import dataclass
from uuid import UUID

from src.application.dto.sync_dto import SyncChangeDTO, SyncChangeResultDTO
from src.domain.entities.store_access import OfflineCutoff
from src.domain.repositories.sync_repository import ISyncRepository


@dataclass
class SyncPushInput:
    store_id: UUID
    device_id: str
    changes: list[SyncChangeDTO]
    user_id: UUID | None = None
    user_role: str | None = None
    # Tienda en consulta o archivada: que cambios entran normal (None = todos).
    cutoff: OfflineCutoff | None = None
    # Sucursal del envío (X-Branch-Id, ya validada): ahí quedan las ventas y el stock.
    branch_id: UUID | None = None


class SyncPushUseCase:
    def __init__(self, repo: ISyncRepository):
        self._repo = repo

    async def execute(self, input: SyncPushInput) -> list[SyncChangeResultDTO]:
        if input.cutoff is None:
            # Con acceso completo, primero las ventas que quedaron en espera
            # (en orden), asi no las adelanta una venta nueva.
            await self._repo.apply_held_changes(input.store_id)
        return await self._repo.push_changes(
            input.store_id,
            input.device_id,
            input.changes,
            input.user_id,
            input.user_role,
            cutoff=input.cutoff,
            branch_id=input.branch_id,
        )
