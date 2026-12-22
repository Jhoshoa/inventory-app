from dataclasses import dataclass
from uuid import UUID

from src.application.exceptions import UnauthorizedError
from src.domain.entities.store_access import access_denied_message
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

        if self._store_repo is not None:
            store = await self._store_repo.get_by_id(user.store_id)
            if store is None:
                raise UnauthorizedError("Tienda no encontrada")

            access = store.access()
            if not access.is_full:
                raise UnauthorizedError(access_denied_message(access))

        if not user.is_active:
            raise UnauthorizedError("Usuario inactivo")

        return self._to_context(user)

    def _to_context(self, user: User) -> CurrentUserContext:
        return CurrentUserContext(
            id=user.id,
            email=user.email,
            store_id=user.store_id,
            full_name=user.full_name,
            role=user.role,
            is_active=user.is_active,
            is_platform_admin=user.is_platform_admin,
        )
