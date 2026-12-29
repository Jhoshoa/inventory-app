from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from src.domain.entities.user import User
from src.domain.repositories.user_repository import IUserRepository
from src.infrastructure.database.models.membership_model import MembershipModel
from src.infrastructure.database.models.user_model import UserModel
from src.infrastructure.database.repositories.membership_repository import ensure_primary_branch


VALID_ROLES = frozenset({"owner", "manager", "cashier"})


def _home_membership():
    """La membresía más antigua de la persona: su "negocio de siempre" (Fase 6b). La 058 creó
    las membresías desde `users.store_id` (con su fecha de alta), así que es el mismo
    negocio; la 069 lo revisó antes de borrar esa columna."""
    oldest = aliased(MembershipModel)
    return (
        select(oldest.id)
        .where(oldest.user_id == UserModel.id)
        .order_by(oldest.created_at.asc(), oldest.store_id.asc())
        .limit(1)
        .correlate(UserModel)
        .scalar_subquery()
    )


def _same_email(email: str):
    """El correo sin importar mayúsculas: una cuenta guardada como "Juan@Gmail.com" es la de la
    invitación a "juan@gmail.com" (las invitaciones y Google lo dan en minúsculas)."""
    return func.lower(UserModel.email) == email.strip().lower()


class UserRepository(IUserRepository):
    """Personas. Desde la Fase 6b `users` es **la cuenta** (correo, nombre, contraseña,
    plataforma) y el negocio, el rol y el estado de cada persona viven **solo** en
    `memberships`: se escriben y se leen ahí. Desde la 6c `users.store_id`/`role` ya no
    existen (migración 069; copia en `legacy_users_store`).

    `User.store_id/role/is_active` de una cuenta salen de su membresía más antigua (el
    negocio de siempre). Las de un negocio (Personas, dueños, avisos de cobro) salen de la
    membresía de ese negocio."""

    def __init__(self, session: AsyncSession):
        self._session = session

    def _accounts(self):
        return select(UserModel, MembershipModel).outerjoin(MembershipModel, MembershipModel.id == _home_membership())

    async def get_by_id(self, user_id: UUID) -> User | None:
        row = (await self._session.execute(self._accounts().where(UserModel.id == user_id))).first()
        return self._to_account(*row) if row else None

    async def get_by_email(self, email: str) -> User | None:
        row = (await self._session.execute(self._accounts().where(_same_email(email)))).first()
        return self._to_account(*row) if row else None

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
            self._accounts().where(UserModel.platform_role.isnot(None), UserModel.is_active.is_(True))
        )
        return [self._to_account(user, home) for user, home in result.all()]

    async def set_platform_role(self, user_id: UUID, role: str | None) -> None:
        model = await self._session.get(UserModel, user_id)
        if model is None:
            return
        model.platform_role = role
        # Columna vieja (047 la dejó para poder volver atrás): se mantiene igual.
        model.is_platform_admin = role == "admin"
        await self._session.flush()

    async def save(self, user: User) -> User:
        return await self._save_account(user, None)

    async def _save_account(self, user: User, password_hash: str | None) -> User:
        """La cuenta en `users` y, si trae negocio, su membresía ahí (si no la tiene). El rol o
        el estado de una membresía que ya existe no cambian aquí: eso es `update_role` /
        `update_status`, en ese negocio."""
        model = await self._session.get(UserModel, user.id)
        if model is None:
            model = UserModel(id=user.id)
            self._session.add(model)
        model.email = user.email
        model.full_name = user.full_name
        model.last_login_at = user.last_login_at
        model.updated_at = datetime.now(UTC)
        if password_hash is not None:
            model.password_hash = password_hash
        await self._session.flush()
        if user.store_id is not None:
            await self._ensure_membership(user)
        found = await self.get_by_id(user.id)
        if found is not None and user.store_id is not None:
            # La persona tal como se pidió guardar (el negocio de esta alta).
            pair = await self._member(user.store_id, user.id)
            if pair is not None:
                return self._to_person(*pair)
        return found

    async def _ensure_membership(self, user: User) -> None:
        exists = await self._session.scalar(
            select(MembershipModel.id).where(MembershipModel.user_id == user.id, MembershipModel.store_id == user.store_id)
        )
        if exists is not None:
            return
        now = datetime.now(UTC)
        role = user.role if user.role in VALID_ROLES else "cashier"
        membership = MembershipModel(
            id=uuid4(),
            user_id=user.id,
            store_id=user.store_id,
            role=role,
            is_active=bool(user.is_active),
            created_at=now,
            updated_at=now,
        )
        self._session.add(membership)
        await self._session.flush()
        if role != "owner":
            await ensure_primary_branch(self._session, membership.id, user.store_id)

    async def update_role(self, store_id: UUID, user_id: UUID, role: str) -> User | None:
        pair = await self._member(store_id, user_id)
        if pair is None:
            return None
        user, membership = pair
        membership.role = role
        membership.updated_at = datetime.now(UTC)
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
        membership.is_active = is_active
        membership.updated_at = datetime.now(UTC)
        await self._session.flush()
        return self._to_person(user, membership)

    async def touch_last_login(self, user_id: UUID) -> User | None:
        model = await self._session.get(UserModel, user_id)
        if not model:
            return None
        model.last_login_at = datetime.now(UTC)
        model.updated_at = datetime.now(UTC)
        await self._session.flush()
        return await self.get_by_id(user_id)

    async def get_by_email_with_password(self, email: str) -> tuple[User, str | None] | None:
        row = (await self._session.execute(self._accounts().where(_same_email(email)))).first()
        if row is None:
            return None
        return (self._to_account(*row), row[0].password_hash)

    async def save_with_password(self, user: User, password_hash: str) -> User:
        return await self._save_account(user, password_hash)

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

    def _to_person(self, user: UserModel, membership: MembershipModel) -> User:
        """La persona tal como es en este negocio: su rol y su estado ahí."""
        entity = self._to_entity(user)
        entity.store_id = membership.store_id
        entity.role = membership.role
        entity.is_active = bool(membership.is_active)
        return entity

    def _to_account(self, model: UserModel, home: MembershipModel | None) -> User:
        """La cuenta con su negocio de siempre (membresía más antigua). Sin ninguna membresía
        (p. ej. personal de la plataforma): sin negocio, rol por defecto y el estado de la
        cuenta."""
        entity = User(
            id=model.id,
            email=model.email,
            full_name=model.full_name,
            is_active=bool(model.is_active) if model.is_active is not None else True,
            platform_role=model.platform_role,
            last_login_at=model.last_login_at,
            updated_at=model.updated_at,
        )
        if home is not None:
            entity.store_id = home.store_id
            entity.role = home.role
            entity.is_active = bool(home.is_active)
        return entity

    def _to_entity(self, model: UserModel) -> User:
        """Solo la cuenta (sin negocio): la persona en un negocio sale de `_to_person`."""
        return self._to_account(model, None)
