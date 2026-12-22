from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID, uuid4


@dataclass
class PlatformAuditEntry:
    """Una accion del personal de la plataforma (PLAN.md §6.8). Solo se agrega."""

    actor_id: UUID
    actor_email: str
    action: str
    store_id: UUID | None = None
    before: dict | None = None
    after: dict | None = None
    reason: str | None = None
    ip: str | None = None
    user_agent: str | None = None
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))
