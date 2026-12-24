"""Lecturas y acciones de Plataforma sobre las tiendas (PLAN.md §6.1-§6.3, §6.5).

La lista se arma en memoria: decenas o cientos de tiendas, y el estado sale de
la misma regla de acceso que usa la app (no se duplica en SQL).
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.application.ports.platform_queries import IPlatformQueries, PlatformStoreRow, StoreHealth
from src.application.use_cases.billing.activate_subscription import MAX_MONTHS, add_months, billing_period_start
from src.application.use_cases.platform.payment_requests import monthly_amount
from src.config.settings import settings
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.entities.features import CATALOG_BY_KEY, resolve_feature
from src.domain.entities.plan import Plan
from src.domain.entities.promotion import (
    SOURCE_PLAN,
    PriceBook,
    Promotion,
    SuggestedAmount,
    quote_price,
    suggest_amount,
)
from src.domain.entities.platform_store_state import PlatformStoreState, platform_state
from src.domain.repositories.billing_audit_log_repository import IBillingAuditLogRepository
from src.domain.repositories.plan_repository import IPlanRepository
from src.domain.repositories.promotion_repository import IPromotionRepository
from src.domain.repositories.platform_audit_log_repository import IPlatformAuditLogRepository
from src.domain.repositories.store_feature_repository import IStoreFeatureRepository
from src.domain.repositories.store_repository import IStoreRepository

BILLING_TZ = ZoneInfo("America/La_Paz")
# "Sin actividad": sin ventas en estos días (o nunca vendió y la tienda ya tiene ese tiempo).
INACTIVE_DAYS = 14
PAYING_STATES = {PlatformStoreState.ACTIVE, PlatformStoreState.DUE_SOON, PlatformStoreState.GRACE}


@dataclass
class StoreSummary:
    row: PlatformStoreRow
    state: PlatformStoreState
    # Precio vigente (especial, promoción o del plan). None si no paga.
    monthly_amount: Decimal | None
    plan: Plan | None = None
    # De dónde sale el precio (Planes v2 §3.4): exempt, custom, promotion o plan.
    price_source: str = SOURCE_PLAN
    promotion: Promotion | None = None
    # Fase 5a: el detalle del monto (plan o promoción, sucursales extra, precio especial).
    price_lines: tuple = ()

    @property
    def store(self):
        return self.row.store


def summarize(row: PlatformStoreRow, now: datetime, plans: dict[str, Plan] | None = None) -> StoreSummary:
    store = row.store
    if plans is None:
        # Sin catálogo de planes: el monto del último pago (antes de la Fase A2).
        last = row.last_payment
        price = monthly_amount(last.amount, last.months) if last and not store.billing_exempt else None
        return StoreSummary(row=row, state=platform_state(store, now), monthly_amount=price)
    plan = plans.get(store.plan_code)
    quote = quote_price(store, plan, getattr(plans, "promotions", ()), now, row.active_branches, row.addons)
    return StoreSummary(
        row=row,
        state=platform_state(store, now),
        monthly_amount=quote.amount,
        plan=plan,
        price_source=quote.source,
        promotion=quote.promotion,
        price_lines=quote.lines,
    )


async def load_plans(
    plan_repo: IPlanRepository | None, promo_repo: IPromotionRepository | None = None, at: datetime | None = None
) -> PriceBook | None:
    """Planes vigentes y las promociones que pueden aplicar desde `at` (Planes v2 §3.4)."""
    if plan_repo is None:
        return None
    promotions = await promo_repo.relevant(at or datetime.now(UTC)) if promo_repo is not None else []
    return PriceBook(await plan_repo.current(), promotions)


def _matches(summary: StoreSummary, q: str) -> bool:
    store = summary.store
    haystack = [store.name, store.phone, store.billing_nit, store.billing_email, store.billing_razon_social]
    for owner in summary.row.owners:
        haystack += [owner.email, owner.full_name]
    return any(q in (value or "").lower() for value in haystack)


def is_inactive(row: PlatformStoreRow, now: datetime) -> bool:
    since = now - timedelta(days=INACTIVE_DAYS)
    if row.last_sale_at is not None:
        return row.last_sale_at < since
    return row.created_at is None or row.created_at < since


class ListPlatformStoresUseCase:
    def __init__(
        self,
        queries: IPlatformQueries,
        plan_repo: IPlanRepository | None = None,
        feature_repo: IStoreFeatureRepository | None = None,
        promo_repo: IPromotionRepository | None = None,
    ):
        self._queries = queries
        self._plans = plan_repo
        self._features = feature_repo
        self._promos = promo_repo

    async def _with_feature(self, summaries: list[StoreSummary], key: str, now: datetime) -> list[StoreSummary]:
        """Tiendas que tienen la función (por su plan o a mano), aunque el interruptor global esté apagado."""
        feature = CATALOG_BY_KEY[key]
        rows = {}
        if self._features is not None:
            rows = {r.store_id: r for r in await self._features.list_all() if r.feature == key}
        return [
            s for s in summaries
            if resolve_feature(
                feature, set(s.plan.features) if s.plan else set(), rows.get(s.store.id), True, now
            ).entitled
        ]

    async def execute(
        self,
        *,
        q: str | None = None,
        state: str | None = None,
        requested: bool = False,
        plan: str | None = None,
        feature: str | None = None,
        inactive: bool = False,
        limit: int | None = 50,
        offset: int = 0,
    ) -> tuple[list[StoreSummary], int, dict[str, int]]:
        now = datetime.now(UTC)
        plans = await load_plans(self._plans, self._promos, now)
        summaries = [summarize(row, now, plans) for row in await self._queries.store_rows()]
        counts: dict[str, int] = {s.value: 0 for s in PlatformStoreState}
        for summary in summaries:
            counts[summary.state.value] += 1
        counts["requested"] = sum(1 for s in summaries if s.row.open_request_at)
        counts["inactive"] = sum(1 for s in summaries if is_inactive(s.row, now))

        if q and q.strip():
            needle = q.strip().lower()
            summaries = [s for s in summaries if _matches(s, needle)]
        if state:
            summaries = [s for s in summaries if s.state.value == state]
        if requested:
            summaries = [s for s in summaries if s.row.open_request_at]
        if plan:
            summaries = [s for s in summaries if s.store.plan_code == plan]
        if inactive:
            summaries = [s for s in summaries if is_inactive(s.row, now)]
        if feature:
            summaries = await self._with_feature(summaries, feature, now)
        # Lo que pide atencion primero: pidio pagar, luego por fecha que vence.
        far = datetime.max.replace(tzinfo=UTC)
        summaries.sort(
            key=lambda s: (
                s.row.open_request_at is None,
                s.store.next_billing_date or s.store.trial_expires_at or far,
                s.store.name.lower(),
            )
        )
        end = None if limit is None else offset + limit
        return summaries[offset:end], len(summaries), counts


@dataclass
class StoreDetail:
    summary: StoreSummary
    health: StoreHealth
    held_sales: int
    archive_at: datetime | None


class GetPlatformStoreUseCase:
    def __init__(
        self,
        queries: IPlatformQueries,
        plan_repo: IPlanRepository | None = None,
        promo_repo: IPromotionRepository | None = None,
    ):
        self._queries = queries
        self._plans = plan_repo
        self._promos = promo_repo

    async def execute(self, store_id: UUID) -> StoreDetail:
        rows = await self._queries.store_rows(store_id)
        if not rows:
            raise NotFoundError("Tienda no encontrada")
        now = datetime.now(UTC)
        summary = summarize(rows[0], now, await load_plans(self._plans, self._promos, now))
        store = summary.store
        archive_at = None
        if summary.state is PlatformStoreState.READ_ONLY:
            since = store.access().since or store.suspended_at
            if since is not None:
                archive_at = since + timedelta(days=settings.STORE_ARCHIVE_AFTER_SUSPENDED_DAYS)
        return StoreDetail(
            summary=summary,
            health=await self._queries.store_health(store_id),
            held_sales=await self._queries.held_sales(store_id),
            archive_at=archive_at,
        )


@dataclass
class PaymentPreview:
    next_billing_date: datetime
    held_sales: int
    suggested_amount: Decimal | None
    currently: str
    # Desglose cuando hay promoción (Planes v2 §3.4): meses con promo y meses normales.
    breakdown: SuggestedAmount | None = None


class PreviewPaymentUseCase:
    """Lo que pasara al registrar el pago, antes de confirmarlo (PLAN.md §6.5)."""

    def __init__(
        self,
        store_repo: IStoreRepository,
        queries: IPlatformQueries,
        plan_repo: IPlanRepository | None = None,
        promo_repo: IPromotionRepository | None = None,
    ):
        self._stores = store_repo
        self._queries = queries
        self._plans = plan_repo
        self._promos = promo_repo

    async def execute(self, store_id: UUID, months: int, paid_at: datetime | None = None) -> PaymentPreview:
        if not 1 <= months <= MAX_MONTHS:
            raise ApplicationError(f"Los meses pagados deben estar entre 1 y {MAX_MONTHS}")
        store = await self._stores.get_by_id(store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")
        if store.billing_exempt:
            raise ConflictError("La tienda está exenta de cobro")
        paid_at = paid_at or datetime.now(UTC)
        rows = await self._queries.store_rows(store_id)
        start = billing_period_start(store, paid_at)
        plans = await load_plans(self._plans, self._promos, min(start, paid_at))
        breakdown = None
        if plans is not None:
            # Mes por mes: la promoción solo en los meses que empiezan mientras está vigente.
            breakdown = suggest_amount(
                store,
                plans.get(store.plan_code),
                plans.promotions,
                [add_months(start, i) for i in range(months)],
                paid_at,
                rows[0].active_branches if rows else 1,
                rows[0].addons if rows else (),
            )
            suggested = breakdown.total
        else:
            monthly = summarize(rows[0], paid_at).monthly_amount if rows else None
            suggested = (monthly * months).quantize(Decimal("0.01")) if monthly is not None else None
        return PaymentPreview(
            next_billing_date=add_months(start, months),
            held_sales=await self._queries.held_sales(store_id),
            suggested_amount=suggested,
            currently=platform_state(store, paid_at).value,
            breakdown=breakdown if breakdown and breakdown.promo_months else None,
        )


@dataclass
class Overview:
    counts: dict[str, int]
    open_requests: int
    oldest_request_at: datetime | None
    stale_requests: int
    due_soon: list[StoreSummary]
    archiving_soon: list[tuple[StoreSummary, datetime]]
    expected_monthly: Decimal
    paying_stores: int
    collected_month: Decimal
    collected_month_count: int
    trials_ended_30d: int
    trials_converted_30d: int
    recent: list = field(default_factory=list)


STALE_REQUEST_DAYS = 7


class PlatformOverviewUseCase:
    def __init__(
        self,
        queries: IPlatformQueries,
        platform_log: IPlatformAuditLogRepository,
        plan_repo: IPlanRepository | None = None,
        promo_repo: IPromotionRepository | None = None,
    ):
        self._queries = queries
        self._log = platform_log
        self._plans = plan_repo
        self._promos = promo_repo

    async def execute(self) -> Overview:
        now = datetime.now(UTC)
        plans = await load_plans(self._plans, self._promos, now)
        summaries = [summarize(row, now, plans) for row in await self._queries.store_rows()]
        counts: dict[str, int] = {s.value: 0 for s in PlatformStoreState}
        for summary in summaries:
            counts[summary.state.value] += 1

        requests = sorted(s.row.open_request_at for s in summaries if s.row.open_request_at)
        due_soon = sorted(
            (s for s in summaries if s.state is PlatformStoreState.DUE_SOON),
            key=lambda s: s.store.next_billing_date,
        )
        archiving: list[tuple[StoreSummary, datetime]] = []
        for summary in summaries:
            if summary.state is PlatformStoreState.READ_ONLY:
                since = summary.store.access(now).since or summary.store.suspended_at
                if since is not None:
                    at = since + timedelta(days=settings.STORE_ARCHIVE_AFTER_SUSPENDED_DAYS)
                    if at - now <= timedelta(days=7):
                        archiving.append((summary, at))
        archiving.sort(key=lambda item: item[1])

        paying = [s for s in summaries if s.state in PAYING_STATES and s.monthly_amount is not None]
        local = now.astimezone(BILLING_TZ)
        month_start = local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        next_month = add_months(month_start, 1)
        collected = await self._queries.payments_between(month_start, next_month)

        # Pruebas que terminaron en los ultimos 30 dias y cuantas pagaron.
        ended = [
            s for s in summaries
            if s.store.trial_expires_at is not None and now - timedelta(days=30) <= s.store.trial_expires_at <= now
        ]
        converted = [s for s in ended if s.row.last_payment is not None]

        return Overview(
            counts=counts,
            open_requests=len(requests),
            # D-P6: no se cierran solas; las de 7 días o más se marcan en la bandeja.
            stale_requests=sum(1 for at in requests if now - at >= timedelta(days=STALE_REQUEST_DAYS)),
            oldest_request_at=requests[0] if requests else None,
            due_soon=due_soon[:10],
            archiving_soon=archiving[:10],
            expected_monthly=sum((s.monthly_amount for s in paying), Decimal("0.00")),
            paying_stores=len(paying),
            collected_month=collected.amount,
            collected_month_count=collected.count,
            trials_ended_30d=len(ended),
            trials_converted_30d=len(converted),
            recent=await self._log.list(limit=10),
        )


class SetStoreBlockedUseCase:
    """Bloquear es por fraude o abuso, no por falta de pago (eso ya lo hace el
    modo consulta). Pide escribir el nombre de la tienda para confirmar."""

    def __init__(self, store_repo: IStoreRepository, audit_repo: IBillingAuditLogRepository):
        self._stores = store_repo
        self._audit = audit_repo

    async def execute(
        self, store_id: UUID, *, blocked: bool, reason: str, confirm_name: str | None, admin_id: UUID, admin_email: str
    ):
        store = await self._stores.get_by_id(store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")
        is_blocked = store.access_status == "blocked"
        if blocked == is_blocked:
            raise ConflictError("La tienda ya está bloqueada" if blocked else "La tienda no está bloqueada")
        if blocked and (confirm_name or "").strip().lower() != store.name.strip().lower():
            raise ApplicationError("Escribe el nombre exacto de la tienda para confirmar el bloqueo")
        await self._stores.update_access_status(store.id, "blocked" if blocked else "active")
        await self._audit.save(
            BillingAuditLogEntry.create(
                store_id=store.id,
                changed_by=admin_id,
                changed_by_email=admin_email,
                reason="store_blocked" if blocked else "store_unblocked",
                old_values={"access_status": store.access_status},
                new_values={"access_status": "blocked" if blocked else "active"},
            )
        )
        return store
