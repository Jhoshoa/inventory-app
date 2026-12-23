from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.user import User
from src.domain.repositories.user_repository import IUserRepository
from src.infrastructure.database.models.membership_model import MembershipModel
from src.infrastructure.database.models.user_model import UserModel
from src.infrastructure.database.repositories.membership_repository import ensure_primary_branch


class UserRepository(IUserRepository):
    """Personas. Las de un negocio (Personas, dueños, avisos de cobro) salen de las
    membresías desde la Fase 2: una persona puede estar en varios negocios y su rol y su
    estado son de cada uno. Con un solo negocio es lo mismo que `users` (el trigger de la
    058 los mantiene iguales)."""

    def __init__(self, session: AsyncSession):
        self._session = session

    async def get_by_id(self, user_id: UUID) -> User | None:
        model = await self._session.get(UserModel, user_id)
        return self._to_entity(model) if model else None

    async def get_by_email(self, email: str) -> User | None:
        result = await self._session.execute(select(UserModel).where(UserModel.email == email))
        model = result.scalar_one_or_none()
        return self._to_entity(model) if model else None

    async def get_by_store(self, store_id: UUID, user_id: UUID) -> User | None:
        pair = await self._member(store_id, user_id)
        return self._to_person(*pair) if pair else None

    async def list_by_store(self, store_id: UUID, limit: int = 50, offset: int = 0) -> tuple[list[User], int]:
        total_result = await self._session.execute(
            select(func.count()).select_from(MembershipModel).where(MembershipModel.store_id == store_id)
        )
        total = int(total_result.scalar_one())
        result = await self._session.execute(
            select(UserModel, MembershipModel)
            .join(MembershipModel, MembershipModel.user_id == UserModel.id)
            .where(MembershipModel.store_id == store_id)
            .order_by(MembershipModel.role.desc(), UserModel.email.asc())
            .limit(limit)
            .offset(offset)
        )
        return [self._to_person(user, membership) for user, membership in result.all()], total

    async def count_active_owners(self, store_id: UUID) -> int:
        result = await self._session.execute(
            select(func.count())
            .select_from(MembershipModel)
            .where(
                MembershipModel.store_id == store_id,
                MembershipModel.role == "owner",
                MembershipModel.is_active.is_(True),
            )
        )
        return int(result.scalar_one())

    async def list_platform_staff(self) -> list[User]:
        result = await self._session.execute(
            select(UserModel).where(UserModel.platform_role.isnot(None), UserModel.is_active.is_(True))
        )
        return [self._to_entity(m) for m in result.scalars()]

    async def set_platform_role(self, user_id: UUID, role: str | None) -> None:
        model = await self._session.get(UserModel, user_id)
        if model is None:
            return
        model.platform_role = role
        # Columna vieja (047 la dejó para poder volver atrás): se mantiene igual.
        model.is_platform_admin = role == "admin"
        await self._session.flush()

    async def save(self, user: User) -> User:
        model = await self._session.get(UserModel, user.id)
        if model is None:
            model = UserModel(id=user.id)
            self._session.add(model)
        model.email = user.email
        model.store_id = user.store_id
        model.full_name = user.full_name
        model.role = user.role
        model.is_active = user.is_active
        model.last_login_at = user.last_login_at
        model.updated_at = datetime.now(UTC)
        await self._session.flush()
        return self._to_entity(model)

    async def update_role(self, store_id: UUID, user_id: UUID, role: str) -> User | None:
        pair = await self._member(store_id, user_id)
        if pair is None:
            return None
        user, membership = pair
        now = datetime.now(UTC)
        if await self._mirrors_user_columns(user, store_id):
            user.role = role
            user.updated_at = now
        membership.role = role
        membership.updated_at = now
        await self._session.flush()
        if role != "owner":
            await ensure_primary_branch(self._session, membership.id, store_id)
        return self._to_person(user, membership)

    async def update_status(self, store_id: UUID, user_id: UUID, is_active: bool) -> User | None:
        """Dar de baja o de alta **en este negocio** (Fase 2): en otro negocio sigue igual."""
        pair = await self._member(store_id, user_id)
        if pair is None:
            return None
        user, membership = pair
        now = datetime.now(UTC)
        if await self._mirrors_user_columns(user, store_id):
            user.is_active = is_active
            user.updated_at = now
        membership.is_active = is_active
        membership.updated_at = now
        await self._session.flush()
        return self._to_person(user, membership)

    async def touch_last_login(self, user_id: UUID) -> User | None:
        model = await self._session.get(UserModel, user_id)
        if not model:
            return None
        model.last_login_at = datetime.now(UTC)
        model.updated_at = datetime.now(UTC)
        await self._session.flush()
        return self._to_entity(model)

    async def get_by_email_with_password(self, email: str) -> tuple[User, str | None] | None:
        result = await self._session.execute(select(UserModel).where(UserModel.email == email))
        model = result.scalar_one_or_none()
        if model is None:
            return None
        return (self._to_entity(model), model.password_hash)

    async def save_with_password(self, user: User, password_hash: str) -> User:
        model = await self._session.get(UserModel, user.id)
        if model is None:
            model = UserModel(id=user.id)
            self._session.add(model)
        model.email = user.email
        model.store_id = user.store_id
        model.full_name = user.full_name
        model.role = user.role
        model.is_active = user.is_active
        model.last_login_at = user.last_login_at
        model.updated_at = datetime.now(UTC)
        model.password_hash = password_hash
        await self._session.flush()
        return self._to_entity(model)

    async def set_password_hash(self, user_id: UUID, password_hash: str) -> None:
        model = await self._session.get(UserModel, user_id)
        if model is not None:
            model.password_hash = password_hash
            model.updated_at = datetime.now(UTC)
            await self._session.flush()

    async def list_active_by_store(self, store_id: UUID) -> list[User]:
        result = await self._session.execute(
            select(UserModel, MembershipModel)
            .join(MembershipModel, MembershipModel.user_id == UserModel.id)
            .where(MembershipModel.store_id == store_id, MembershipModel.is_active.is_(True))
        )
        return [self._to_person(user, membership) for user, membership in result.all()]

    async def _member(self, store_id: UUID, user_id: UUID) -> tuple[UserModel, MembershipModel] | None:
        row = (
            await self._session.execute(
                select(UserModel, MembershipModel)
                .join(MembershipModel, MembershipModel.user_id == UserModel.id)
                .where(MembershipModel.store_id == store_id, UserModel.id == user_id)
            )
        ).first()
        return (row[0], row[1]) if row else None

    async def _mirrors_user_columns(self, user: UserModel, store_id: UUID) -> bool:
        """`users.role` / `users.is_active` (lo viejo, para poder volver a "legacy") se
        siguen escribiendo solo para quien está en un único negocio, el de siempre: ahí
        son lo mismo que su membresía. Con varios negocios quedan como estaban; si se
        escribieran, el trigger de la 058 copiaría ese estado a la membresía de siempre
        (p. ej. volvería a dar de alta a alguien dado de baja ahí)."""
        if user.store_id != store_id:
            return False
        memberships = await self._session.scalar(
            select(func.count()).select_from(MembershipModel).where(MembershipModel.user_id == user.id)
        )
        return int(memberships or 0) <= 1

    def _to_person(self, user: UserModel, membership: MembershipModel) -> User:
        """La persona tal como es en este negocio: su rol y su estado ahí."""
        entity = self._to_entity(user)
        entity.store_id = membership.store_id
        entity.role = membership.role
        entity.is_active = bool(membership.is_active)
        return entity

    def _to_entity(self, model: UserModel) -> User:
        return User(
            id=model.id,
            email=model.email,
            store_id=model.store_id,
            full_name=model.full_name,
            role=model.role,
            is_active=model.is_active,
            platform_role=model.platform_role,
            last_login_at=model.last_login_at,
            updated_at=model.updated_at,
        )
