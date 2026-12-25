from dataclasses import dataclass
from uuid import UUID

from src.domain.entities.countries import apply_store_locale, locale_for_new_store
from src.domain.entities.store import Store
from src.domain.entities.user import User
from src.domain.repositories.store_repository import IStoreRepository
from src.domain.repositories.user_repository import IUserRepository


@dataclass
class RegisterStoreOwnerInput:
    user_id: UUID
    email: str
    full_name: str
    store_name: str
    store_id: UUID | None = None
    password_hash: str | None = None
    country: str | None = None  # None = Bolivia


@dataclass
class RegisterStoreOwnerResult:
    store: Store
    user: User


class RegisterStoreOwnerUseCase:
    def __init__(self, store_repo: IStoreRepository, user_repo: IUserRepository):
        self._store_repo = store_repo
        self._user_repo = user_repo

    async def execute(self, input: RegisterStoreOwnerInput) -> RegisterStoreOwnerResult:
        if input.store_id:
            store = Store(id=input.store_id, name=input.store_name)
        else:
            store = Store.create(input.store_name)
        apply_store_locale(store, locale_for_new_store(input.country))
        store.trial_expires_at = Store.calculate_trial_expiry()
        store = await self._store_repo.save(store)
        user_entity = User(
            id=input.user_id,
            email=input.email,
            store_id=store.id,
            full_name=input.full_name,
            role="owner",
            is_active=True,
        )
        if input.password_hash is not None:
            user = await self._user_repo.save_with_password(user_entity, input.password_hash)
        else:
            user = await self._user_repo.save(user_entity)
        return RegisterStoreOwnerResult(store=store, user=user)
