from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.plan import Plan
from src.domain.repositories.plan_repository import IPlanRepository
from src.infrastructure.database.models.plan_model import PlanModel


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


class PlanRepository(IPlanRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def current(self) -> dict[str, Plan]:
        now = datetime.now(UTC)
        result = await self._session.execute(select(PlanModel).order_by(PlanModel.effective_from.asc()))
        plans: dict[str, Plan] = {}
        for model in result.scalars():
            plan = self._to_entity(model)
            if plan.effective_from <= now:
                plans[plan.code] = plan  # la última en vigencia gana
        return plans

    async def codes(self) -> set[str]:
        result = await self._session.execute(select(PlanModel.code).distinct())
        return set(result.scalars())

    async def history(self, code: str, limit: int = 20) -> list[Plan]:
        result = await self._session.execute(
            select(PlanModel).where(PlanModel.code == code).order_by(PlanModel.effective_from.desc()).limit(limit)
        )
        return [self._to_entity(model) for model in result.scalars()]

    async def add(self, plan: Plan) -> Plan:
        self._session.add(
            PlanModel(
                id=plan.id,
                code=plan.code,
                name=plan.name,
                monthly_price=plan.monthly_price,
                extra_branch_price=plan.extra_branch_price,
                branches_included=plan.branches_included,
                branches_max=plan.branches_max,
                currency=plan.currency,
                is_public=plan.is_public,
                description=plan.description,
                features=list(plan.features),
                effective_from=plan.effective_from,
                created_by_email=plan.created_by_email,
                created_at=plan.created_at,
                retired_at=plan.retired_at,
            )
        )
        await self._session.flush()
        return plan

    @staticmethod
    def _to_entity(model: PlanModel) -> Plan:
        return Plan(
            id=model.id,
            code=model.code,
            name=model.name,
            monthly_price=Decimal(model.monthly_price),
            extra_branch_price=Decimal(model.extra_branch_price) if model.extra_branch_price is not None else None,
            branches_included=int(model.branches_included or 1),
            branches_max=model.branches_max,
            currency=model.currency,
            is_public=bool(model.is_public),
            description=model.description,
            features=list(model.features or []),
            effective_from=_aware(model.effective_from),
            created_by_email=model.created_by_email,
            created_at=_aware(model.created_at),
            retired_at=_aware(model.retired_at),
        )
