"""Pedir el borrado de la cuenta (fase B2, docs/mobile/PLAN.md §8).

Apple exige poder pedir el borrado desde la app y Google Play un enlace para pedirlo.

- La persona **pide** (web o app). Hay **30 días** para arrepentirse: puede cancelar.
- Mientras tanto, cada tienda donde es la **única dueña** queda en solo lectura (no se borra
  un negocio que otra persona también maneja).
- La plataforma **exporta** los datos y, pasados los 30 días, **ejecuta** el borrado (o lo
  rechaza con motivo). Nada se borra solo.
- Al ejecutar: las tiendas de las que era única dueña pierden productos, ventas, caja, stock
  y equipo; quedan el registro de cobros (contabilidad) y la tienda sin datos. La persona
  sale de las demás tiendas y su usuario queda anónimo (las ventas que hizo siguen, sin su
  nombre ni correo). Su acceso (correo y Google) se borra.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from uuid import UUID

WAIT_DAYS = 30

STATUS_PENDING = "pending"
STATUS_CANCELLED = "cancelled"
STATUS_REJECTED = "rejected"
STATUS_COMPLETED = "completed"
STATUSES = (STATUS_PENDING, STATUS_CANCELLED, STATUS_REJECTED, STATUS_COMPLETED)

SOURCES = ("web", "app")
MAX_REASON = 500

DELETED_STORE_NAME = "Tienda eliminada"
DELETED_USER_NAME = "Usuario eliminado"
DELETED_EMAIL_DOMAIN = "deleted.invalid"


def anonymous_email(user_id: UUID) -> str:
    """Único (la columna lo exige) y que nunca recibe correo (.invalid, RFC 2606)."""
    return f"borrado-{user_id.hex}@{DELETED_EMAIL_DOMAIN}"


def mask_email(email: str) -> str:
    """Lo que queda en el registro tras borrar: `a***@gmail.com`."""
    local, _, domain = (email or "").partition("@")
    return f"{local[:1]}***@{domain}" if domain else "***"


@dataclass
class AccountDeletionRequest:
    id: UUID
    user_id: UUID
    user_email: str
    requested_at: datetime
    scheduled_for: datetime
    source: str = "web"
    reason: str | None = None
    status: str = STATUS_PENDING
    # Tiendas que se borran (única dueña), fijadas al pedir y de nuevo al ejecutar.
    store_ids: list[str] = field(default_factory=list)
    cancelled_at: datetime | None = None
    decided_by_email: str | None = None
    decided_at: datetime | None = None
    decision_note: str | None = None
    exported_at: datetime | None = None
    exported_by_email: str | None = None
    completed_at: datetime | None = None
    # El acceso (Supabase) se borra después de guardar: si falla, se reintenta.
    auth_deleted_at: datetime | None = None

    @property
    def is_pending(self) -> bool:
        return self.status == STATUS_PENDING

    def is_due(self, now: datetime | None = None) -> bool:
        now = now or datetime.now(UTC)
        scheduled = self.scheduled_for if self.scheduled_for.tzinfo else self.scheduled_for.replace(tzinfo=UTC)
        return now >= scheduled

    @staticmethod
    def create(
        *, user_id: UUID, user_email: str, source: str, reason: str | None, store_ids: list[UUID], now: datetime | None = None
    ) -> AccountDeletionRequest:
        now = now or datetime.now(UTC)
        return AccountDeletionRequest(
            id=uuid.uuid4(),
            user_id=user_id,
            user_email=user_email,
            requested_at=now,
            scheduled_for=now + timedelta(days=WAIT_DAYS),
            source=source,
            reason=reason,
            store_ids=[str(s) for s in store_ids],
        )
