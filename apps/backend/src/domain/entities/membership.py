"""Una persona en un negocio, con su rol y sus sucursales (plan de sucursales §3.5)."""

from dataclasses import dataclass, field
from datetime import datetime
from uuid import UUID


@dataclass
class Membership:
    id: UUID
    user_id: UUID
    store_id: UUID
    role: str
    is_active: bool
    # Sucursales donde trabaja un Encargado o un Cajero. El Dueño ve todas (sin filas).
    branch_ids: frozenset[UUID] = field(default_factory=frozenset)
    last_used_at: datetime | None = None
    # La más antigua es el "negocio de siempre" (Fase 6b: reemplaza a users.store_id).
    created_at: datetime | None = None


@dataclass(frozen=True)
class BranchRef:
    """Lo mínimo de una sucursal activa para elegir la del contexto."""

    id: UUID
    name: str
    is_primary: bool
