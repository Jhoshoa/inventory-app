"""Fase 4d: sucursales extra en solo lectura cuando Multi-sucursal se quita o vence (plan de
sucursales §6.10, D-B9).

Una sucursal que no es la Principal, sin Multi-sucursal activa (fila vencida, quitada o el
global apagado), **no abre caja, no vende en línea y no recibe stock ni ajustes**. Sí:

- cerrar la caja que quedó abierta (no se traba el efectivo del día);
- recibir o cancelar las transferencias en camino (§6.10);
- las ventas sin conexión que ya se hicieron (la sincronización no cambia: nunca se pierde
  una venta; sin abrir caja no se empiezan días nuevos);
- ver todo (reportes, stock, ventas) y desactivarla.

La Principal nunca queda en solo lectura: las tiendas de una sola sucursal no cambian.
Se pide en las rutas que escriben en la sucursal de la petición (lista cerrada, a
propósito: un bloqueo por defecto como el de la suscripción trabaría cambiar de sucursal,
cerrar caja o la sesión).
"""

from uuid import UUID

from fastapi import Depends

from src.application.exceptions import ForbiddenError
from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.application.use_cases.branches.store_feature import included_feature_active
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation.dependencies import (
    get_plan_repo,
    get_store_feature_repo,
    get_store_repo,
    require_active_user,
)

BRANCH_READ_ONLY = (
    "Esta sucursal está en solo lectura porque Multi-sucursal ya no está activa. Puedes ver sus datos, "
    "cerrar la caja y recibir o cancelar transferencias en camino. Escríbenos para activarla de nuevo."
)


class BranchReadOnlyError(ForbiddenError):
    error = "branch_read_only"


async def branch_read_only(
    user: CurrentUserContext,
    stores: StoreRepository,
    plans: PlanRepository,
    features: StoreFeatureRepository,
) -> bool:
    if user.branch_id is None or user.branch_is_primary:
        return False
    return not await included_feature_active(stores, plans, features, UUID(str(user.store_id)), "multi_branch")


async def require_branch_writable(
    user: CurrentUserContext = Depends(require_active_user),
    stores: StoreRepository = Depends(get_store_repo),
    plans: PlanRepository = Depends(get_plan_repo),
    features: StoreFeatureRepository = Depends(get_store_feature_repo),
) -> CurrentUserContext:
    if await branch_read_only(user, stores, plans, features):
        raise BranchReadOnlyError(BRANCH_READ_ONLY)
    return user
