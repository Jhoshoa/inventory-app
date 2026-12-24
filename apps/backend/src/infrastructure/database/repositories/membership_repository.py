from collections import defaultdict
from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.membership import BranchRef, Membership
from src.domain.repositories.membership_repository import IMembershipRepository
from src.infrastructure.database.models.branch_model import BranchModel
from src.infrastructure.database.models.membership_model import MembershipBranchModel, MembershipModel


class MembershipRepository(IMembershipRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def list_for_user(self, user_id: UUID) -> list[Membership]:
        rows = (
            await self._session.execute(
                select(MembershipModel, MembershipBranchModel.branch_id)
                .outerjoin(MembershipBranchModel, MembershipBranchModel.membership_id == MembershipModel.id)
                .where(MembershipModel.user_id == user_id)
            )
        ).all()
        models: dict[UUID, MembershipModel] = {}
        branches: dict[UUID, set[UUID]] = defaultdict(set)
        for model, branch_id in rows:
            models[model.id] = model
            if branch_id is not None:
                branches[model.id].add(branch_id)
        return [
            Membership(
                id=model.id,
                user_id=model.user_id,
                store_id=model.store_id,
                role=model.role,
                is_active=bool(model.is_active),
                branch_ids=frozenset(branches[model.id]),
                last_used_at=model.last_used_at,
                created_at=model.created_at,
            )
            for model in models.values()
        ]

    async def active_branches(self, store_id: UUID) -> list[BranchRef]:
        rows = (
            await self._session.execute(
                select(BranchModel.id, BranchModel.name, BranchModel.is_primary)
                .where(BranchModel.store_id == store_id, BranchModel.is_active.is_(True))
                .order_by(BranchModel.is_primary.desc(), BranchModel.name.asc())
            )
        ).all()
        return [BranchRef(id=row[0], name=row[1], is_primary=bool(row[2])) for row in rows]

    async def touch_last_used(self, membership_id: UUID, when: datetime) -> None:
        await self._session.execute(
            update(MembershipModel).where(MembershipModel.id == membership_id).values(last_used_at=when)
        )
        await self._session.flush()

    async def add(self, user_id: UUID, store_id: UUID, role: str, last_used_at: datetime | None = None) -> Membership:
        now = datetime.now(UTC)
        model = MembershipModel(
            id=uuid4(),
            user_id=user_id,
            store_id=store_id,
            role=role,
            is_active=True,
            last_used_at=last_used_at,
            created_at=now,
            updated_at=now,
        )
        self._session.add(model)
        await self._session.flush()
        branch_ids: frozenset[UUID] = frozenset()
        if role != "owner":
            branch_ids = await ensure_primary_branch(self._session, model.id, store_id)
        return Membership(
            id=model.id,
            user_id=user_id,
            store_id=store_id,
            role=role,
            is_active=True,
            branch_ids=branch_ids,
            last_used_at=last_used_at,
        )


    async def branches_by_user(self, store_id: UUID) -> dict[UUID, list[UUID]]:
        rows = await self._session.execute(
            select(MembershipModel.user_id, MembershipBranchModel.branch_id)
            .join(MembershipBranchModel, MembershipBranchModel.membership_id == MembershipModel.id)
            .join(BranchModel, BranchModel.id == MembershipBranchModel.branch_id)
            .where(
                MembershipModel.store_id == store_id,
                MembershipModel.role != "owner",
                BranchModel.is_active.is_(True),
            )
            .order_by(BranchModel.is_primary.desc(), BranchModel.name.asc())
        )
        result: dict[UUID, list[UUID]] = defaultdict(list)
        for user_id, branch_id in rows.all():
            result[user_id].append(branch_id)
        return dict(result)

    async def set_branches(self, store_id: UUID, user_id: UUID, branch_ids: list[UUID]) -> None:
        membership_id = await self._session.scalar(
            select(MembershipModel.id).where(MembershipModel.store_id == store_id, MembershipModel.user_id == user_id)
        )
        if membership_id is None:
            return
        wanted = set(branch_ids)
        rows = (
            await self._session.execute(
                select(MembershipBranchModel, BranchModel.is_active)
                .join(BranchModel, BranchModel.id == MembershipBranchModel.branch_id)
                .where(MembershipBranchModel.membership_id == membership_id)
            )
        ).all()
        current = set()
        for row, is_active in rows:
            current.add(row.branch_id)
            if is_active and row.branch_id not in wanted:
                await self._session.delete(row)
        for branch_id in wanted - current:
            self._session.add(MembershipBranchModel(membership_id=membership_id, branch_id=branch_id, store_id=store_id))
        await self._session.flush()


async def ensure_primary_branch(session: AsyncSession, membership_id: UUID, store_id: UUID) -> frozenset[UUID]:
    """Un Encargado o Cajero sin sucursal queda en la Principal (lo mismo que hace el
    trigger de la 058 para el negocio de siempre). Devuelve sus sucursales."""
    current = set(
        (
            await session.execute(
                select(MembershipBranchModel.branch_id).where(MembershipBranchModel.membership_id == membership_id)
            )
        ).scalars()
    )
    if current:
        return frozenset(current)
    primary = await session.scalar(
        select(BranchModel.id).where(BranchModel.store_id == store_id, BranchModel.is_primary.is_(True))
    )
    if primary is None:
        return frozenset()
    session.add(MembershipBranchModel(membership_id=membership_id, branch_id=primary, store_id=store_id))
    await session.flush()
    return frozenset({primary})
