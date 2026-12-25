"""¿La tienda tiene una función? (plan de sucursales §4.3: una sola pregunta).

Global del despliegue encendido y (su plan la incluye o fila manual vigente), con la
misma regla que Plataforma (`resolve_feature`). La API rechaza lo que la función no
permite; esconder botones no basta.
"""

from datetime import UTC, datetime
from uuid import UUID

from src.config.settings import settings
from src.domain.entities.features import CATALOG, CATALOG_BY_KEY, FeatureState, plan_limits, resolve_feature
from src.domain.repositories.plan_repository import IPlanRepository
from src.domain.repositories.store_feature_repository import IStoreFeatureRepository
from src.domain.repositories.store_repository import IStoreRepository

MULTI_BRANCH = "multi_branch"


def feature_globals() -> dict[str, bool]:
    """Interruptores globales del despliegue (variables de entorno, Dokploy). Una función
    sin interruptor (`global_setting=None`) está siempre encendida a nivel global."""
    return {
        f.key: True if f.global_setting is None else bool(getattr(settings, f.global_setting, False))
        for f in CATALOG
    }


async def store_feature(
    store_repo: IStoreRepository,
    plan_repo: IPlanRepository,
    feature_repo: IStoreFeatureRepository,
    store_id: UUID,
    key: str,
) -> FeatureState:
    feature = CATALOG_BY_KEY[key]
    store = await store_repo.get_by_id(store_id)
    plan = (await plan_repo.current()).get(store.plan_code) if store is not None else None
    row = next((r for r in await feature_repo.list_by_store(store_id) if r.feature == key), None)
    return resolve_feature(
        feature,
        set(plan.features) if plan else set(),
        row,
        feature_globals().get(key, False),
        datetime.now(UTC),
        plan_limits(plan).get(key),
    )


async def included_feature_active(
    store_repo: IStoreRepository,
    plan_repo: IPlanRepository,
    feature_repo: IStoreFeatureRepository,
    store_id: UUID,
    key: str,
) -> bool:
    """Una función de sucursales: activa por sí misma o con Multi-sucursal (D-B7: incluidas
    por ahora; la tabla ya permite venderlas aparte)."""
    for candidate in (key, MULTI_BRANCH):
        if (await store_feature(store_repo, plan_repo, feature_repo, store_id, candidate)).active:
            return True
    return False


async def manager_role_allowed(
    store_repo: IStoreRepository,
    plan_repo: IPlanRepository,
    feature_repo: IStoreFeatureRepository,
    store_id: UUID,
) -> bool:
    """El rol Encargado: con su función o con Multi-sucursal."""
    return await included_feature_active(store_repo, plan_repo, feature_repo, store_id, "branch_manager_role")
