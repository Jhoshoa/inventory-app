from abc import ABC, abstractmethod
from uuid import UUID

from src.domain.entities.platform_audit_entry import PlatformAuditEntry


class IPlatformAuditLogRepository(ABC):
    """Solo agregar y leer: no hay update ni delete a proposito."""

    @abstractmethod
    async def add(self, entry: PlatformAuditEntry) -> None: ...

    @abstractmethod
    async def list(
        self,
        *,
        store_id: UUID | None = None,
        actor_id: UUID | None = None,
        action: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[PlatformAuditEntry]: ...
