from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.platform_audit_entry import PlatformAuditEntry
from src.domain.repositories.platform_audit_log_repository import IPlatformAuditLogRepository
from src.infrastructure.database.models.platform_audit_log_model import PlatformAuditLogModel


def _aware(value):
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


def _naive(value: datetime) -> datetime:
    # Igual que platform_queries: se compara en UTC (SQLite guarda sin zona).
    return value.astimezone(UTC).replace(tzinfo=None) if value.tzinfo else value


class PlatformAuditLogRepository(IPlatformAuditLogRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def add(self, entry: PlatformAuditEntry) -> None:
        self._session.add(
            PlatformAuditLogModel(
                id=entry.id,
                actor_id=entry.actor_id,
                actor_email=entry.actor_email,
                action=entry.action,
                store_id=entry.store_id,
                before=entry.before,
                after=entry.after,
                reason=entry.reason,
                ip=entry.ip,
                user_agent=entry.user_agent,
                created_at=entry.created_at,
            )
        )
        await self._session.flush()

    async def list(
        self,
        *,
        store_id: UUID | None = None,
        actor_id: UUID | None = None,
        action: str | None = None,
        start: datetime | None = None,
        end: datetime | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[PlatformAuditEntry]:
        query = select(PlatformAuditLogModel)
        if store_id is not None:
            query = query.where(PlatformAuditLogModel.store_id == store_id)
        if actor_id is not None:
            query = query.where(PlatformAuditLogModel.actor_id == actor_id)
        if action is not None:
            query = query.where(PlatformAuditLogModel.action == action)
        if start is not None:
            query = query.where(PlatformAuditLogModel.created_at >= _naive(start))
        if end is not None:
            query = query.where(PlatformAuditLogModel.created_at < _naive(end))
        query = query.order_by(PlatformAuditLogModel.created_at.desc()).limit(limit).offset(offset)
        result = await self._session.execute(query)
        return [
            PlatformAuditEntry(
                id=m.id,
                actor_id=m.actor_id,
                actor_email=m.actor_email,
                action=m.action,
                store_id=m.store_id,
                before=m.before,
                after=m.after,
                reason=m.reason,
                ip=m.ip,
                user_agent=m.user_agent,
                created_at=_aware(m.created_at),
            )
            for m in result.scalars()
        ]

    async def actors(self) -> "list[tuple[UUID, str]]":  # `list` es un método de esta clase
        result = await self._session.execute(
            select(PlatformAuditLogModel.actor_id, func.max(PlatformAuditLogModel.actor_email))
            .group_by(PlatformAuditLogModel.actor_id)
            .order_by(func.max(PlatformAuditLogModel.actor_email))
        )
        return [(actor_id, email) for actor_id, email in result.all()]
