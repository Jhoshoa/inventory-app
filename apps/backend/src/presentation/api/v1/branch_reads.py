"""Reportes de todas las sucursales juntas (Fase 3d, plan §6.8).

Las rutas GET de reportes y descargas aceptan `?branch=all`. Sin el parámetro todo sigue
igual: la sucursal de la petición (la de la sesión). Con `all`, solo el dueño y solo con
la función (Reportes consolidados, incluida en Multi-sucursal: D-B7); se olvida la
sucursal de la petición y se lee todo el negocio. Estas rutas no escriben nada.
"""

from dataclasses import dataclass, field
from typing import Literal
from uuid import UUID

from fastapi import Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from src.application.exceptions import ForbiddenError
from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.application.use_cases.branches.store_feature import included_feature_active
from src.domain.entities.store_permissions import StoreRole
from src.infrastructure.database.branch_defaults import clear_request_branch
from src.infrastructure.database.repositories.branch_repository import BranchRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation.dependencies import (
    get_branch_repo,
    get_db_session,
    get_plan_repo,
    get_store_feature_repo,
    get_store_repo,
    require_active_user,
)

ALL_BRANCHES = "all"
OWNER_ONLY = "Solo el dueño ve todas las sucursales juntas."
CONSOLIDATED_OFF = "Ver todas las sucursales juntas viene con Multi-sucursal. Escríbenos para activarlo."


@dataclass(frozen=True)
class BranchReads:
    consolidated: bool = False
    # Nombre de cada sucursal (también las inactivas: tienen historia), solo en el consolidado.
    names: dict[UUID, str] | None = field(default=None)


async def branch_reads(
    branch: Literal["all"] | None = Query(default=None),
    user: CurrentUserContext = Depends(require_active_user),
    session: AsyncSession = Depends(get_db_session, scope="function"),
    store_repo: StoreRepository = Depends(get_store_repo),
    plan_repo: PlanRepository = Depends(get_plan_repo),
    feature_repo: StoreFeatureRepository = Depends(get_store_feature_repo),
    branch_repo: BranchRepository = Depends(get_branch_repo),
) -> BranchReads:
    if branch != ALL_BRANCHES:
        return BranchReads()
    if user.role != StoreRole.OWNER:
        raise ForbiddenError(OWNER_ONLY)
    store_id = UUID(str(user.store_id))
    if not await included_feature_active(store_repo, plan_repo, feature_repo, store_id, "consolidated_reports"):
        raise ForbiddenError(CONSOLIDATED_OFF)
    clear_request_branch(session, store_id)
    return BranchReads(True, {b.id: b.name for b in await branch_repo.list_by_store(store_id)})
