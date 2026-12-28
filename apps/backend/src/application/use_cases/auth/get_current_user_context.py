from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from src.application.exceptions import StoreBlockedError, UnauthorizedError
from src.application.use_cases.auth.store_context import pick_membership, resolve_branch
from src.domain.entities.store_access import AccessLevel, StoreAccess, access_denied_message, enters_read_only
from src.domain.entities.store_permissions import StorePermission, role_can
from src.domain.entities.user import User
from src.domain.repositories.membership_repository import IMembershipRepository
from src.domain.repositories.store_repository import IStoreRepository
from src.domain.repositories.user_repository import IUserRepository


@dataclass
class CurrentUserContext:
    id: UUID
    email: str
    store_id: UUID
    full_name: str | None
    role: str
    is_active: bool
    is_platform_admin: bool = False
    platform_role: str | None = None
    # full | read_only | archived (store_access.AccessLevel).
    access_level: str = "full"
    # Por qué (store_access.AccessReason); "deletion_requested" cambia el texto del 402 (B2).
    access_reason: str = "ok"
    # Corte de las ventas sin conexion cuando no hay acceso completo.
    read_only_since: datetime | None = None
    # Sucursal de esta peticion (Fase 1c) y las sucursales donde puede trabajar la
    # persona (None = todas: el dueno). `branch_is_primary` decide donde se escribe el
    # stock (Fase 3a: la Principal en products, las demas en product_stock).
    branch_id: UUID | None = None
    branch_ids: frozenset[UUID] | None = None
    branch_is_primary: bool = True

    def can(self, permission: StorePermission) -> bool:
        """Lo que el rol permite en este negocio (store_permissions.py)."""
        return role_can(self.role, permission)


class GetCurrentUserContextUseCase:
    def __init__(
        self,
        user_repo: IUserRepository,
        store_repo: IStoreRepository | None = None,
        membership_repo: IMembershipRepository | None = None,
    ):
        self._user_repo = user_repo
        self._store_repo = store_repo
        self._membership_repo = membership_repo

    async def execute(
        self,
        raw_user: dict,
        requested_store: str | None = None,
        requested_branch: str | None = None,
    ) -> CurrentUserContext:
        user_id = UUID(str(raw_user["id"]))
        user = await self._user_repo.get_by_id(user_id)
        if user is None:
            raise UnauthorizedError("Usuario local no encontrado")

        # El negocio, el rol y el estado salen de la membresía (Fase 6b: siempre). Sin
        # repositorio de membresías (algunas pruebas del acceso a la tienda), los de la
        # cuenta: su negocio de siempre (UserRepository._to_account).
        membership_branch_ids: frozenset[UUID] | None = None
        if self._membership_repo is not None:
            membership = pick_membership(
                await self._membership_repo.list_for_user(user.id), user.store_id, requested_store
            )
            if membership is None:
                raise UnauthorizedError("Usuario sin tienda asignada")
            user.store_id = membership.store_id
            user.role = membership.role
            # Fase 2: el estado es el de la membresia (dado de baja en ESTE negocio). No
            # existe todavia la suspension de cuentas en la plataforma: si algun dia existe,
            # tendra su propia columna.
            user.is_active = membership.is_active
            membership_branch_ids = membership.branch_ids
        if user.store_id is None:
            raise UnauthorizedError("Usuario sin tienda asignada")

        access_level = AccessLevel.FULL.value
        access_reason = "ok"
        read_only_since = None
        if self._store_repo is not None:
            store = await self._store_repo.get_by_id(user.store_id)
            if store is None:
                raise UnauthorizedError("Tienda no encontrada")

            access = store.access()
            access_level = self._resolve_access_level(access)
            access_reason = access.reason.value
            read_only_since = access.since

        if not user.is_active:
            raise UnauthorizedError("Usuario inactivo")

        context = self._to_context(user, access_level)
        context.read_only_since = read_only_since
        context.access_reason = access_reason
        if self._membership_repo is not None:
            active_branches = await self._membership_repo.active_branches(user.store_id)
            context.branch_id, context.branch_ids = resolve_branch(
                user.role, membership_branch_ids, active_branches, requested_branch
            )
            context.branch_is_primary = next(
                (branch.is_primary for branch in active_branches if branch.id == context.branch_id), True
            )
        return context

    @staticmethod
    def _resolve_access_level(access: StoreAccess) -> str:
        """Nivel con el que entra la persona, o error si no puede entrar.

        Sin el modo consulta activado se mantiene lo de antes: sin acceso
        completo no se entra. Con el modo consulta, entra en consulta o
        archivada y cada ruta decide (subscription_policy.py).
        """
        if access.is_full:
            return AccessLevel.FULL.value
        if access.level is AccessLevel.BLOCKED:
            raise StoreBlockedError(access_denied_message(access))
        if not enters_read_only(access):
            raise UnauthorizedError(access_denied_message(access))
        return access.level.value

    def _to_context(self, user: User, access_level: str = AccessLevel.FULL.value) -> CurrentUserContext:
        return CurrentUserContext(
            id=user.id,
            email=user.email,
            store_id=user.store_id,
            full_name=user.full_name,
            role=user.role,
            is_active=user.is_active,
            is_platform_admin=user.is_platform_admin,
            platform_role=user.platform_role,
            access_level=access_level,
        )
