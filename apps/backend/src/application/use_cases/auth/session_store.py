"""Con qué negocio entra la persona y cómo cambia de negocio (plan de sucursales §6.1-6.2,
Fase 2).

Solo con `MEMBERSHIP_READ_SOURCE=membership` (en "legacy" la persona tiene un solo
negocio: `users.store_id`, como siempre).

- **Al entrar o renovar la sesión**: el negocio que pide el equipo (el de su sesión, para
  que renovar nunca la cambie de tienda), si todavía puede entrar ahí; si no, la última
  tienda que eligió; si nunca eligió, la de siempre. Se salta una tienda donde ya no
  trabaja o que está bloqueada si tiene otra donde sí puede entrar.
- **Cambiar** (`switch_store`): solo a una tienda donde trabaja y que puede abrir; queda
  como la última elegida (`memberships.last_used_at`).

Con una sola membresía todo es igual que antes: entra a esa o recibe el mismo error.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from src.application.exceptions import ForbiddenError, NotFoundError, UnauthorizedError
from src.application.use_cases.auth.store_context import order_memberships
from src.config.settings import settings
from src.domain.entities.membership import Membership
from src.domain.entities.store import Store
from src.domain.entities.store_access import AccessLevel, access_denied_message
from src.domain.repositories.membership_repository import IMembershipRepository
from src.domain.repositories.store_repository import IStoreRepository

INACTIVE_MESSAGE = "Usuario inactivo"
NOT_MEMBER_MESSAGE = "No tienes acceso a esa tienda"
LEFT_STORE_MESSAGE = "Ya no tienes acceso a esa tienda"


def store_entry_error(store: Store | None) -> str | None:
    """Por qué no se puede entrar a la tienda (None = sí se puede). La misma regla que el
    login de siempre: con el modo consulta, una tienda en consulta o archivada entra."""
    if store is None:
        return None
    access = store.access()
    if access.is_full:
        return None
    if settings.READ_ONLY_MODE_ENABLED and access.level in (AccessLevel.READ_ONLY, AccessLevel.ARCHIVED):
        return None
    return access_denied_message(access)


def reads_memberships() -> bool:
    return settings.MEMBERSHIP_READ_SOURCE == "membership"


@dataclass(frozen=True)
class SessionStore:
    membership: Membership
    store: Store | None
    # Tiendas donde la persona trabaja hoy (activas): con 2 o más la web muestra el cambio.
    stores_count: int


def _parse(value: str | UUID | None) -> UUID | None:
    if value is None or isinstance(value, UUID):
        return value
    try:
        return UUID(value.strip())
    except (AttributeError, ValueError):
        return None


async def choose_session_store(
    membership_repo: IMembershipRepository,
    store_repo: IStoreRepository,
    *,
    user_id: UUID,
    home_store_id: UUID | None,
    requested_store_id: str | UUID | None = None,
) -> SessionStore:
    """La tienda de la sesión, o UnauthorizedError con el mismo texto que el login de antes."""
    memberships = await membership_repo.list_for_user(user_id)
    active = [m for m in memberships if m.is_active]
    if not active:
        raise UnauthorizedError(INACTIVE_MESSAGE if memberships else "No se pudo resolver la tienda del usuario")

    requested = _parse(requested_store_id)
    ordered = order_memberships(active, home_store_id)
    if requested is not None:
        ordered.sort(key=lambda m: 0 if m.store_id == requested else 1)

    first_error: str | None = None
    for membership in ordered:
        store = await store_repo.get_by_id(membership.store_id)
        error = store_entry_error(store)
        if error is None:
            return SessionStore(membership=membership, store=store, stores_count=len(active))
        first_error = first_error or error
    raise UnauthorizedError(first_error or INACTIVE_MESSAGE)


async def switch_store(
    membership_repo: IMembershipRepository,
    store_repo: IStoreRepository,
    *,
    user_id: UUID,
    store_id: UUID,
) -> SessionStore:
    """Cambiar de tienda sin cerrar sesión. Queda como la última elegida."""
    memberships = await membership_repo.list_for_user(user_id)
    membership = next((m for m in memberships if m.store_id == store_id), None)
    if membership is None:
        raise NotFoundError(NOT_MEMBER_MESSAGE)
    if not membership.is_active:
        raise ForbiddenError(LEFT_STORE_MESSAGE)
    store = await store_repo.get_by_id(store_id)
    if store is None:
        raise NotFoundError(NOT_MEMBER_MESSAGE)
    error = store_entry_error(store)
    if error is not None:
        raise ForbiddenError(error)
    now = datetime.now(UTC)
    await membership_repo.touch_last_used(membership.id, now)
    membership.last_used_at = now
    return SessionStore(
        membership=membership, store=store, stores_count=sum(1 for m in memberships if m.is_active)
    )


@dataclass(frozen=True)
class StoreOption:
    store_id: UUID
    store_name: str
    role: str
    last_used_at: datetime | None
    # Por qué no se puede abrir (bloqueada); None = se puede.
    unavailable_reason: str | None


async def list_store_options(
    membership_repo: IMembershipRepository,
    store_repo: IStoreRepository,
    *,
    user_id: UUID,
    home_store_id: UUID | None,
) -> list[StoreOption]:
    """Las tiendas donde la persona trabaja hoy, en el orden en que se eligen al entrar."""
    active = [m for m in await membership_repo.list_for_user(user_id) if m.is_active]
    options = []
    for membership in order_memberships(active, home_store_id):
        store = await store_repo.get_by_id(membership.store_id)
        if store is None:
            continue
        options.append(
            StoreOption(
                store_id=store.id,
                store_name=store.name,
                role=membership.role,
                last_used_at=membership.last_used_at,
                unavailable_reason=store_entry_error(store),
            )
        )
    return options
