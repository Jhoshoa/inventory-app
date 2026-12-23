from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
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
