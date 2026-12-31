from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from src.application.dto.sync_dto import SyncPullChangeDTO
from src.domain.repositories.sync_repository import ISyncRepository


@dataclass
class SyncPullInput:
    store_id: UUID
    device_id: str
    since: datetime
    include_cost: bool = True
    # Sucursal de la petición (X-Branch-Id o la de siempre): su stock, ventas y movimientos.
    branch_id: UUID | None = None
    # Solo estas entidades (None = todas, como piden las apps viejas).
    entities: frozenset[str] | None = None


class SyncPullUseCase:
    def __init__(self, repo: ISyncRepository):
        self._repo = repo

    async def execute(self, input: SyncPullInput) -> list[SyncPullChangeDTO]:
        return await self._repo.get_updates_since(
            input.store_id,
            input.since,
            include_cost=input.include_cost,
            branch_id=input.branch_id,
            entities=input.entities,
        )
