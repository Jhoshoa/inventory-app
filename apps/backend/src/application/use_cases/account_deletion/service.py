"""Pedir, cancelar, rechazar y ejecutar el borrado de una cuenta (fase B2).

Ver `domain/entities/account_deletion.py` para las reglas. Aquí:

- **Qué se borra** se decide con las membresías de hoy: cada tienda donde la persona es la
  única dueña activa se borra entera; de las demás solo sale ella. Se calcula al pedir (para
  ponerlas en solo lectura y mostrarlo) y otra vez al ejecutar (si entró otra dueña en esos
  30 días, esa tienda ya no se borra).
- **Ejecutar** exige: pedido abierto, 30 días cumplidos, exportación descargada y escribir el
  correo de la cuenta. Todo va en una transacción; el acceso (Supabase) se borra después y,
  si falla, se puede reintentar sin repetir lo demás.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.application.ports.account_purge import IAccountPurger
from src.domain.entities.account_deletion import (
    MAX_REASON,
    SOURCES,
    STATUS_CANCELLED,
    STATUS_COMPLETED,
    STATUS_PENDING,
    STATUS_REJECTED,
    AccountDeletionRequest,
    mask_email,
)
from src.domain.entities.user import User


@dataclass(frozen=True)
class StoreImpact:
    store_id: UUID
    name: str
    role: str
    # True: es la única dueña y la tienda se borra entera. False: solo sale ella.
    deleted: bool


@dataclass
class ExecutionResult:
    request: AccountDeletionRequest
    deleted_store_ids: list[UUID]
    left_store_ids: list[UUID]
    photo_urls: list[str] = field(default_factory=list)
    rows: dict[str, int] = field(default_factory=dict)


def _clean(value: str | None) -> str | None:
    value = (value or "").strip()
    return value[:MAX_REASON] or None


def day(value: datetime) -> str:
    return value.strftime("%d/%m/%Y")


class AccountDeletionService:
    def __init__(self, request_repo, membership_repo, store_repo, user_repo):
        self._requests = request_repo
        self._memberships = membership_repo
        self._stores = store_repo
        self._users = user_repo

    async def impact(self, user_id: UUID) -> list[StoreImpact]:
        result: list[StoreImpact] = []
        for membership in await self._memberships.list_for_user(user_id):
            store = await self._stores.get_by_id(membership.store_id)
            if store is None or store.deleted_at is not None:
                continue
            sole_owner = (
                membership.role == "owner"
                and membership.is_active
                and await self._users.count_active_owners(membership.store_id) <= 1
            )
            result.append(StoreImpact(store.id, store.name, membership.role, sole_owner))
        return sorted(result, key=lambda s: (not s.deleted, s.name.lower()))

    async def current(self, user_id: UUID) -> AccountDeletionRequest | None:
        return await self._requests.pending_for_user(user_id)

    async def request(self, user: User, *, source: str, reason: str | None, now: datetime | None = None) -> AccountDeletionRequest:
        if source not in SOURCES:
            raise ApplicationError("Origen no válido")
        if user.platform_role:
            raise ConflictError(
                "Tu cuenta es del equipo de la plataforma: pide a otra persona administradora que te quite el rol antes."
            )
        existing = await self._requests.pending_for_user(user.id)
        if existing is not None:
            return existing  # pedir dos veces no crea otro ni cambia la fecha
        impact = await self.impact(user.id)
        deleted = [s.store_id for s in impact if s.deleted]
        request = AccountDeletionRequest.create(
            user_id=user.id, user_email=user.email, source=source, reason=_clean(reason), store_ids=deleted, now=now
        )
        if not await self._requests.add_if_new(request):
            existing = await self._requests.pending_for_user(user.id)
            if existing is None:
                raise ConflictError("No se pudo registrar el pedido. Vuelve a intentar.")
            return existing
        await self._stores.set_deletion_requested(deleted, request.requested_at)
        return request

    async def cancel(self, user_id: UUID, now: datetime | None = None) -> AccountDeletionRequest:
        pending = await self._requests.pending_for_user(user_id)
        if pending is None:
            raise NotFoundError("No tienes un pedido de borrado abierto")
        await self._close(pending, STATUS_CANCELLED, cancelled_at=now or datetime.now(UTC))
        return await self._requests.get(pending.id)

    async def reject(self, request_id: UUID, *, note: str, by_email: str, now: datetime | None = None) -> AccountDeletionRequest:
        if len((note or "").strip()) < 3:
            raise ApplicationError("Escribe el motivo (lo ve la persona)")
        pending = await self._pending(request_id)
        now = now or datetime.now(UTC)
        await self._close(
            pending, STATUS_REJECTED, decided_at=now, decided_by_email=by_email, decision_note=note.strip()[:MAX_REASON]
        )
        return await self._requests.get(request_id)

    async def mark_exported(self, request_id: UUID, *, by_email: str, now: datetime | None = None) -> AccountDeletionRequest:
        pending = await self._pending(request_id)
        await self._requests.set_values(pending.id, exported_at=now or datetime.now(UTC), exported_by_email=by_email)
        return await self._requests.get(request_id)

    async def execute(
        self, request_id: UUID, *, purger: IAccountPurger, confirm_email: str, by_email: str, now: datetime | None = None
    ) -> ExecutionResult:
        now = now or datetime.now(UTC)
        pending = await self._requests.get_for_update(request_id)
        if pending is None:
            raise NotFoundError("Pedido no encontrado")
        if not pending.is_pending:
            raise ConflictError("Ese pedido ya no está abierto")
        if not pending.is_due(now):
            raise ConflictError(f"Todavía no: se puede borrar desde el {day(pending.scheduled_for)} (30 días para cancelar)")
        if pending.exported_at is None:
            raise ConflictError("Primero descarga la exportación de sus datos")
        if (confirm_email or "").strip().lower() != pending.user_email.strip().lower():
            raise ApplicationError("Escribe el correo de la cuenta para confirmar")

        impact = await self.impact(pending.user_id)
        deleted = [s.store_id for s in impact if s.deleted]
        left = [s.store_id for s in impact if not s.deleted]
        # Una tienda marcada al pedir que ya no se borra (entró otra dueña): vuelve a la normalidad.
        no_longer = [UUID(s) for s in pending.store_ids if UUID(s) not in deleted]
        await self._stores.set_deletion_requested(no_longer, None)

        result = ExecutionResult(request=pending, deleted_store_ids=deleted, left_store_ids=left)
        for store_id in deleted:
            result.photo_urls.extend(await purger.photo_urls(store_id))
            for table, count in (await purger.purge_store(store_id, now)).items():
                result.rows[table] = result.rows.get(table, 0) + count
        for table, count in (await purger.anonymize_user(pending.user_id, pending.user_email)).items():
            result.rows[table] = result.rows.get(table, 0) + count

        done = await self._requests.update_if(
            pending.id,
            from_status=STATUS_PENDING,
            status=STATUS_COMPLETED,
            completed_at=now,
            decided_at=now,
            decided_by_email=by_email,
            store_ids=deleted,
            user_email=mask_email(pending.user_email),
            reason=None,
        )
        if not done:
            raise ConflictError("Ese pedido ya no está abierto")
        result.request = await self._requests.get(pending.id)
        return result

    async def mark_auth_deleted(self, request_id: UUID, now: datetime | None = None) -> None:
        await self._requests.set_values(request_id, auth_deleted_at=now or datetime.now(UTC))

    async def _pending(self, request_id: UUID) -> AccountDeletionRequest:
        pending = await self._requests.get_for_update(request_id)
        if pending is None:
            raise NotFoundError("Pedido no encontrado")
        if not pending.is_pending:
            raise ConflictError("Ese pedido ya no está abierto")
        return pending

    async def _close(self, pending: AccountDeletionRequest, status: str, **values) -> None:
        if not await self._requests.update_if(pending.id, from_status=STATUS_PENDING, status=status, **values):
            raise ConflictError("Ese pedido ya no está abierto")
        await self._stores.set_deletion_requested([UUID(s) for s in pending.store_ids], None)
