"""Qué negocio y qué sucursal pide cada petición, y si la persona puede usarlos
(plan de sucursales §3.6).

El navegador solo *propone* el negocio (cabecera X-Store-Id) y la sucursal (X-Branch-Id);
la API decide en cada petición:

- **Negocio**: sin cabecera, el de la persona (Fase 2: el último que eligió). Con cabecera,
  tiene que ser uno donde la persona tiene membresía; si no, 409 `store_context_mismatch`
  sin aplicar nada (Fase 0). Desde la 1c se valida contra las membresías cuando
  `MEMBERSHIP_READ_SOURCE=membership`.
- **Sucursal** (Fase 1c): sin cabecera, la Principal (o la primera donde trabaja la
  persona). Con cabecera, tiene que ser una sucursal activa del negocio donde la persona
  trabaja; si no, 409 `branch_context_mismatch`. El Dueño trabaja en todas.
"""

from collections.abc import Sequence
from uuid import UUID

from src.application.exceptions import (
    BranchContextMismatchError,
    ForbiddenError,
    StoreContextMismatchError,
)
from src.domain.entities.membership import BranchRef, Membership
from src.domain.entities.store_permissions import StoreRole

STORE_HEADER = "x-store-id"
BRANCH_HEADER = "x-branch-id"


def _requested_id(value: str | None, error: type[Exception]) -> UUID | None:
    if value is None or not value.strip():
        return None
    try:
        return UUID(value.strip())
    except ValueError as exc:
        raise error() from exc


def check_requested_store(requested: str | None, active_store_id: UUID) -> None:
    """Sin cabecera: el negocio de la persona (como siempre). Con cabecera: debe coincidir."""
    requested_id = _requested_id(requested, StoreContextMismatchError)
    if requested_id is not None and requested_id != active_store_id:
        raise StoreContextMismatchError()


def pick_membership(
    memberships: Sequence[Membership], preferred_store_id: UUID | None, requested: str | None
) -> Membership | None:
    """La membresía de esta petición. Una inactiva se devuelve igual (la persona no entra,
    como hoy con users.is_active); None = no tiene negocio.

    Con cabecera: esa (si no es de la persona, 409). Sin cabecera (Fase 2): la activa
    usada por última vez; si nunca eligió, la de su negocio de siempre (`users.store_id`).
    Con una sola membresía, siempre esa: igual que antes."""
    requested_id = _requested_id(requested, StoreContextMismatchError)
    if requested_id is not None:
        for membership in memberships:
            if membership.store_id == requested_id:
                return membership
        raise StoreContextMismatchError()
    ordered = order_memberships(memberships, preferred_store_id)
    active = [m for m in ordered if m.is_active]
    if active:
        return active[0]
    return ordered[0] if ordered else None


def order_memberships(memberships: Sequence[Membership], preferred_store_id: UUID | None) -> list[Membership]:
    """Orden de preferencia (Fase 2): la última usada primero; las nunca usadas después,
    con el negocio de siempre adelante. Siempre el mismo orden (desempate por id)."""

    def key(membership: Membership):
        used = membership.last_used_at
        return (
            0 if used is not None else 1,
            -used.timestamp() if used is not None else 0,
            0 if membership.store_id == preferred_store_id else 1,
            str(membership.store_id),
        )

    return sorted(memberships, key=key)


def resolve_branch(
    role: str,
    membership_branch_ids: frozenset[UUID] | None,
    active_branches: Sequence[BranchRef],
    requested: str | None,
) -> tuple[UUID | None, frozenset[UUID] | None]:
    """(sucursal de la petición, sucursales permitidas; None = todas).

    `membership_branch_ids` None = no se sabe (lectura "legacy"): todas las activas.
    """
    active_ids = [branch.id for branch in active_branches]
    if role == StoreRole.OWNER or membership_branch_ids is None:
        allowed_ids = active_ids
        allowed: frozenset[UUID] | None = None if role == StoreRole.OWNER else frozenset(active_ids)
    else:
        allowed_ids = [branch_id for branch_id in active_ids if branch_id in membership_branch_ids]
        allowed = frozenset(allowed_ids)

    requested_id = _requested_id(requested, BranchContextMismatchError)
    if requested_id is not None:
        if requested_id not in allowed_ids:
            raise BranchContextMismatchError()
        return requested_id, allowed
    if not allowed_ids:
        if not active_ids:
            # Negocio sin sucursal activa: solo código anterior a la 056 (branch_defaults la crea).
            return None, allowed
        raise ForbiddenError("No tienes ninguna sucursal asignada en este negocio")
    # La Principal va primero (active_branches) si la persona trabaja ahí.
    return allowed_ids[0], allowed
