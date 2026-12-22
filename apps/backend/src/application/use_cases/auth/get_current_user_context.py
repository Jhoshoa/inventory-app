from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from src.application.exceptions import StoreBlockedError, UnauthorizedError
from src.config.settings import settings
from src.domain.entities.store_access import AccessLevel, StoreAccess, access_denied_message
from src.domain.entities.user import User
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
    # Corte de las ventas sin conexion cuando no hay acceso completo.
    read_only_since: datetime | None = None


class GetCurrentUserContextUseCase:
    def __init__(
        self,
        user_repo: IUserRepository,
        store_repo: IStoreRepository | None = None,
    ):
        self._user_repo = user_repo
        self._store_repo = store_repo

    async def execute(self, raw_user: dict) -> CurrentUserContext:
        user_id = UUID(str(raw_user["id"]))
        user = await self._user_repo.get_by_id(user_id)
        if user is None:
            raise UnauthorizedError("Usuario local no encontrado")
        if user.store_id is None:
            raise UnauthorizedError("Usuario sin tienda asignada")

        access_level = AccessLevel.FULL.value
        read_only_since = None
        if self._store_repo is not None:
            store = await self._store_repo.get_by_id(user.store_id)
            if store is None:
                raise UnauthorizedError("Tienda no encontrada")

            access = store.access()
            access_level = self._resolve_access_level(access)
            read_only_since = access.since

        if not user.is_active:
            raise UnauthorizedError("Usuario inactivo")

        context = self._to_context(user, access_level)
        context.read_only_since = read_only_since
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
        if not settings.READ_ONLY_MODE_ENABLED:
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
