"""Funciones por tienda desde Plataforma (PLAN §6.7 y §8, mockup P6).

- Estado = global encendido y (plan la incluye o fila manual prendida y vigente).
- "Según el plan" borra la fila manual: la tienda vuelve a lo de su plan.
- Al vencer una fila manual, la tienda vuelve sola a lo de su plan; el cambio queda
  en el historial.
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from src.application.exceptions import ApplicationError, NotFoundError
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.entities.features import (
    plan_limits,
    CATALOG,
    CATALOG_BY_KEY,
    MANUAL,
    MAX_LIMIT,
    FeatureDef,
    FeatureState,
    StoreFeature,
    resolve_feature,
    resolve_features,
)
from src.domain.repositories.billing_audit_log_repository import IBillingAuditLogRepository
from src.domain.repositories.plan_repository import IPlanRepository
from src.domain.repositories.store_feature_repository import IStoreFeatureRepository
from src.domain.repositories.store_repository import IStoreRepository

MAX_EXPIRY = timedelta(days=730)
FeatureMode = Literal["on", "off", "plan"]


def feature_snapshot(state: FeatureState) -> dict:
    """Para los registros: lo que se ve de una función, sin datos de más."""
    return {
        "feature": state.feature.key,
        "enabled": state.entitled,
        "origin": state.origin,
        "limit": state.limit,
        "expires_at": state.expires_at.isoformat() if state.expires_at else None,
        "charged": bool(state.manual.charged) if state.manual else False,
    }


@dataclass
class FeatureCatalogItem:
    feature: FeatureDef
    global_on: bool
    plans: list[str]  # nombres de los planes que la incluyen
    stores: int  # tiendas a las que les corresponde (sin mirar el global)
    manual_stores: int  # de esas o no, cuántas tienen una fila manual vigente


class ListFeaturesUseCase:
    def __init__(self, plan_repo: IPlanRepository, feature_repo: IStoreFeatureRepository, store_rows_loader):
        self._plans = plan_repo
        self._features = feature_repo
        self._rows = store_rows_loader

    async def execute(self, globals_on: dict[str, bool]) -> list[FeatureCatalogItem]:
        now = datetime.now(UTC)
        plans = await self._plans.current()
        stores = [r.store for r in await self._rows() if r.store.access_status != "archived"]
        rows_by_store: dict[UUID, list[StoreFeature]] = {}
        for row in await self._features.list_all():
            rows_by_store.setdefault(row.store_id, []).append(row)

        items = []
        for feature in CATALOG:
            entitled = manual = 0
            for store in stores:
                plan = plans.get(store.plan_code)
                in_plan = set(plan.features) if plan else set()
                row = next((r for r in rows_by_store.get(store.id, []) if r.feature == feature.key), None)
                state = resolve_feature(feature, in_plan, row, globals_on.get(feature.key, False), now)
                entitled += state.entitled
                manual += state.origin == MANUAL
            items.append(
                FeatureCatalogItem(
                    feature=feature,
                    global_on=globals_on.get(feature.key, False),
                    plans=[p.name for p in plans.values() if feature.key in p.features],
                    stores=entitled,
                    manual_stores=manual,
                )
            )
        return items


@dataclass
class StoreFeatures:
    plan_name: str | None
    items: list[FeatureState] = field(default_factory=list)


class GetStoreFeaturesUseCase:
    def __init__(self, store_repo: IStoreRepository, plan_repo: IPlanRepository, feature_repo: IStoreFeatureRepository):
        self._stores = store_repo
        self._plans = plan_repo
        self._features = feature_repo

    async def execute(self, store_id: UUID, globals_on: dict[str, bool]) -> StoreFeatures:
        store = await self._stores.get_by_id(store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")
        plan = (await self._plans.current()).get(store.plan_code)
        rows = await self._features.list_by_store(store_id)
        return StoreFeatures(
            plan_name=plan.name if plan else None,
            items=resolve_features(set(plan.features) if plan else set(), rows, globals_on, plan_limits=plan_limits(plan)),
        )


@dataclass
class SetStoreFeatureInput:
    store_id: UUID
    feature: str
    mode: FeatureMode
    reason: str
    admin_id: UUID
    admin_email: str
    limit_value: int | None = None
    expires_at: datetime | None = None
    # Fase 5d: se cobra como complemento (la ruta comprueba que tenga precio).
    charged: bool = False


@dataclass
class SetStoreFeatureResult:
    changed: bool
    before: FeatureState
    after: FeatureState


class SetStoreFeatureUseCase:
    def __init__(
        self,
        store_repo: IStoreRepository,
        plan_repo: IPlanRepository,
        feature_repo: IStoreFeatureRepository,
        audit_repo: IBillingAuditLogRepository,
    ):
        self._stores = store_repo
        self._plans = plan_repo
        self._features = feature_repo
        self._audit = audit_repo

    async def execute(self, data: SetStoreFeatureInput, globals_on: dict[str, bool]) -> SetStoreFeatureResult:
        feature = CATALOG_BY_KEY.get(data.feature)
        if feature is None:
            raise NotFoundError("Esa función no existe")
        store = await self._stores.get_by_id(data.store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")

        now = datetime.now(UTC)
        limit, expires_at = self._validate(feature, data, now)
        plan = (await self._plans.current()).get(store.plan_code)
        in_plan = set(plan.features) if plan else set()
        global_on = globals_on.get(feature.key, False)
        row = next((r for r in await self._features.list_by_store(store.id) if r.feature == feature.key), None)
        before = resolve_feature(feature, in_plan, row, global_on, now)

        if data.mode == "plan":
            if row is None:
                return SetStoreFeatureResult(False, before, before)
            await self._features.delete(store.id, feature.key)
            after = resolve_feature(feature, in_plan, None, global_on, now)
            if before.origin != MANUAL:
                # Era una fila vencida: se limpia, pero para la tienda nada cambia.
                return SetStoreFeatureResult(False, before, after)
        else:
            enabled = data.mode == "on"
            charged = bool(data.charged) and enabled
            same = (
                before.origin == MANUAL
                and before.entitled == enabled
                and before.limit == limit
                and before.expires_at == expires_at
                and bool(row.charged if row else False) == charged
            )
            if same:
                return SetStoreFeatureResult(False, before, before)
            saved = await self._features.upsert(
                StoreFeature(
                    store_id=store.id,
                    feature=feature.key,
                    enabled=enabled,
                    limit_value=limit,
                    source=MANUAL,
                    granted_by=data.admin_id,
                    granted_by_email=data.admin_email,
                    granted_at=now,
                    expires_at=expires_at,
                    note=data.reason,
                    charged=charged,
                )
            )
            after = resolve_feature(feature, in_plan, saved, global_on, now)

        await self._audit.save(
            BillingAuditLogEntry.create(
                store_id=store.id,
                changed_by=data.admin_id,
                changed_by_email=data.admin_email,
                reason="feature_changed",
                old_values=feature_snapshot(before),
                new_values=feature_snapshot(after),
            )
        )
        return SetStoreFeatureResult(True, before, after)

    @staticmethod
    def _validate(feature: FeatureDef, data: SetStoreFeatureInput, now: datetime) -> tuple[int | None, datetime | None]:
        if data.mode == "plan":
            return None, None
        limit = data.limit_value if data.mode == "on" else None
        if limit is not None:
            if feature.limit_label is None:
                raise ApplicationError(f"{feature.name} no tiene límite")
            if not 1 <= limit <= MAX_LIMIT:
                raise ApplicationError(f"El límite debe estar entre 1 y {MAX_LIMIT}")
        expires_at = data.expires_at
        if expires_at is not None:
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=UTC)
            if expires_at <= now:
                raise ApplicationError("La fecha de fin ya pasó")
            if expires_at > now + MAX_EXPIRY:
                raise ApplicationError("La fecha de fin puede ser de hasta 2 años")
        return limit, expires_at
