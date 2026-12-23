"""Promociones: crear, terminar y listar (docs/planes-v2/PLAN.md §3.4)."""

from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.application.use_cases.billing.set_due_date import BILLING_TZ, end_of_day
from src.domain.entities.promotion import STATUS_ENDED, Promotion
from src.domain.repositories.plan_repository import IPlanRepository
from src.domain.repositories.promotion_repository import IPromotionRepository
from src.domain.repositories.store_repository import IStoreRepository

MAX_DAYS = 366  # 12 meses
MAX_STORES = 200
MAX_OPEN = 50
CENTS = Decimal("0.01")


def start_of_day(day: date) -> datetime:
    """00:00 de Bolivia de ese día, en UTC."""
    return datetime.combine(day, time.min, tzinfo=BILLING_TZ).astimezone(UTC)


@dataclass
class CreatePromotionInput:
    name: str
    plan_code: str
    monthly_price: Decimal
    starts_on: date
    ends_on: date
    reason: str
    actor_email: str
    store_ids: list[UUID] | None = None


@dataclass
class CreatePromotionResult:
    promotion: Promotion
    plan_price: Decimal
    # Tiendas a las que no les cambia nada: tienen precio especial o no pagan.
    skipped_stores: list[str]


class CreatePromotionUseCase:
    def __init__(self, promo_repo: IPromotionRepository, plan_repo: IPlanRepository, store_repo: IStoreRepository,
                 store_rows_loader):
        self._promos = promo_repo
        self._plans = plan_repo
        self._stores = store_repo
        self._rows = store_rows_loader

    async def execute(self, data: CreatePromotionInput, now: datetime | None = None) -> CreatePromotionResult:
        now = now or datetime.now(UTC)
        name = " ".join((data.name or "").split())
        if not 2 <= len(name) <= 60:
            raise ApplicationError("El nombre debe tener entre 2 y 60 letras")
        if len((data.reason or "").strip()) < 3:
            raise ApplicationError("Escribe el motivo")
        plan = (await self._plans.current()).get(data.plan_code)
        if plan is None:
            raise NotFoundError("Plan no encontrado")
        if plan.retired_at is not None:
            raise ConflictError("Ese plan está retirado")
        price = Decimal(data.monthly_price).quantize(CENTS, rounding=ROUND_HALF_UP)
        if price < 1 or price >= plan.monthly_price:
            raise ApplicationError(
                f"El precio de promoción va de Bs 1 a menos de Bs {plan.monthly_price:.2f} (el precio del plan). "
                "Para que no pague, usa Sin cobro"
            )
        today = now.astimezone(BILLING_TZ).date()
        if data.starts_on < today:
            raise ApplicationError("La promoción no puede empezar antes de hoy")
        if data.ends_on < data.starts_on:
            raise ApplicationError("El fin debe ser después del inicio")
        if data.ends_on > today + timedelta(days=MAX_DAYS):
            raise ApplicationError("Como máximo 12 meses desde hoy")
        open_now = [p for p in await self._promos.relevant(now) if p.status(now) != STATUS_ENDED]
        if len(open_now) >= MAX_OPEN:
            raise ConflictError(f"Hay {MAX_OPEN} promociones vigentes o programadas: termina alguna antes")

        store_ids = list(dict.fromkeys(data.store_ids or []))
        if len(store_ids) > MAX_STORES:
            raise ApplicationError(f"Como máximo {MAX_STORES} tiendas por promoción")
        rows = {row.store.id: row.store for row in await self._rows()}
        if store_ids:
            missing = [s for s in store_ids if s not in rows]
            if missing:
                raise NotFoundError("Alguna tienda elegida no existe")
            elsewhere = [rows[s].name for s in store_ids if rows[s].plan_code != plan.code]
            if elsewhere:
                raise ApplicationError(f"No están en {plan.name}: {', '.join(sorted(elsewhere)[:5])}")
            targets = [rows[s] for s in store_ids]
        else:
            targets = [s for s in rows.values() if s.plan_code == plan.code]
        skipped = sorted(s.name for s in targets if s.billing_exempt or s.custom_price is not None)

        starts_at = max(start_of_day(data.starts_on), now) if data.starts_on == today else start_of_day(data.starts_on)
        promotion = await self._promos.add(
            Promotion(
                name=name,
                plan_code=plan.code,
                monthly_price=price,
                starts_at=starts_at,
                ends_at=end_of_day(data.ends_on),
                reason=data.reason.strip(),
                created_by_email=data.actor_email,
                created_at=now,
                store_ids=frozenset(store_ids),
            )
        )
        return CreatePromotionResult(promotion=promotion, plan_price=plan.monthly_price, skipped_stores=skipped)


class EndPromotionUseCase:
    """Terminar antes de su fecha (con motivo). Nada se borra."""

    def __init__(self, promo_repo: IPromotionRepository):
        self._promos = promo_repo

    async def execute(self, promotion_id: UUID, actor_email: str, reason: str, now: datetime | None = None) -> Promotion:
        now = now or datetime.now(UTC)
        if len((reason or "").strip()) < 3:
            raise ApplicationError("Escribe el motivo")
        promotion = await self._promos.get(promotion_id)
        if promotion is None:
            raise NotFoundError("Promoción no encontrada")
        if promotion.status(now) == STATUS_ENDED:
            raise ConflictError("Esa promoción ya terminó")
        ended = await self._promos.end(promotion_id, now, actor_email, reason.strip())
        return ended or replace(promotion, ended_at=now)


@dataclass
class PromotionItem:
    promotion: Promotion
    status: str
    plan_name: str
    plan_price: Decimal | None
    # Tiendas que hoy pagan el precio de esta promoción.
    paying_stores: int
    store_names: list[str]


class ListPromotionsUseCase:
    def __init__(self, promo_repo: IPromotionRepository, plan_repo: IPlanRepository, store_rows_loader):
        self._promos = promo_repo
        self._plans = plan_repo
        self._rows = store_rows_loader

    async def execute(self, now: datetime | None = None) -> list[PromotionItem]:
        from src.domain.entities.promotion import best_promotion

        now = now or datetime.now(UTC)
        plans = await self._plans.current()
        promotions = await self._promos.list_recent()
        stores = [row.store for row in await self._rows()]
        by_id = {s.id: s for s in stores}
        relevant = [p for p in promotions if p.is_active(now)]
        paying: dict[UUID, int] = {}
        for store in stores:
            if store.billing_exempt or store.custom_price is not None:
                continue
            best = best_promotion(store, relevant, now)
            if best is not None:
                paying[best.id] = paying.get(best.id, 0) + 1
        items = []
        for p in promotions:
            plan = plans.get(p.plan_code)
            items.append(
                PromotionItem(
                    promotion=p,
                    status=p.status(now),
                    plan_name=plan.name if plan else p.plan_code,
                    plan_price=plan.monthly_price if plan else None,
                    paying_stores=paying.get(p.id, 0),
                    store_names=sorted(by_id[s].name for s in p.store_ids if s in by_id),
                )
            )
        order = {"active": 0, "scheduled": 1, "ended": 2}
        items.sort(key=lambda i: (order[i.status], i.promotion.ends_at if i.status != "ended" else -i.promotion.created_at.timestamp()))
        return items
