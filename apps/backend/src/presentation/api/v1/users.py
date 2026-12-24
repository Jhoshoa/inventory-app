from uuid import UUID

from fastapi import APIRouter, Depends, Query

from src.domain.entities.store_permissions import StorePermission
from src.application.dto.user_dto import (
    UpdateUserBranchesDTO,
    UpdateUserRoleDTO,
    UpdateUserStatusDTO,
    UserBranchesResponseDTO,
    UserListResponseDTO,
    UserResponseDTO,
)
from src.application.use_cases.branches.store_feature import manager_role_allowed
from src.application.use_cases.users.person_branches import SetPersonBranchesUseCase, check_role_allowed
from src.application.use_cases.users.list_users import ListUsersInput, ListUsersUseCase
from src.application.use_cases.users.update_user_role import (
    UpdateUserRoleInput,
    UpdateUserRoleUseCase,
)
from src.application.use_cases.users.update_user_status import (
    UpdateUserStatusInput,
    UpdateUserStatusUseCase,
)
from src.infrastructure.database.repositories.membership_repository import MembershipRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.presentation.dependencies import (
    get_membership_repo,
    get_plan_repo,
    get_store_feature_repo,
    get_store_repo,
    get_user_repo,
    require_permission,
)

router = APIRouter(prefix="/users", tags=["users"])


@router.get("", response_model=UserListResponseDTO)
async def list_users(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user=Depends(require_permission(StorePermission.PEOPLE_MANAGE)),
    repo: UserRepository = Depends(get_user_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    users, total = await ListUsersUseCase(repo).execute(
        ListUsersInput(store_id=current_user.store_id, limit=limit, offset=offset)
    )
    branches = await membership_repo.branches_by_user(current_user.store_id)
    items = [
        UserResponseDTO.model_validate(user).model_copy(
            update={"branch_ids": None if user.role == "owner" else branches.get(user.id, [])}
        )
        for user in users
    ]
    return UserListResponseDTO(items=items, total=total, limit=limit, offset=offset)


@router.patch("/{user_id}/role", response_model=UserResponseDTO)
async def update_user_role(
    user_id: UUID,
    dto: UpdateUserRoleDTO,
    current_user=Depends(require_permission(StorePermission.PEOPLE_MANAGE)),
    repo: UserRepository = Depends(get_user_repo),
    stores: StoreRepository = Depends(get_store_repo),
    plans: PlanRepository = Depends(get_plan_repo),
    features: StoreFeatureRepository = Depends(get_store_feature_repo),
):
    if dto.role.value == "manager":
        check_role_allowed("manager", await manager_role_allowed(stores, plans, features, current_user.store_id))
    return await UpdateUserRoleUseCase(repo).execute(
        UpdateUserRoleInput(
            store_id=current_user.store_id,
            actor_user_id=current_user.id,
            user_id=user_id,
            role=dto.role.value,
        )
    )


@router.patch("/{user_id}/status", response_model=UserResponseDTO)
async def update_user_status(
    user_id: UUID,
    dto: UpdateUserStatusDTO,
    current_user=Depends(require_permission(StorePermission.PEOPLE_MANAGE)),
    repo: UserRepository = Depends(get_user_repo),
):
    return await UpdateUserStatusUseCase(repo).execute(
        UpdateUserStatusInput(
            store_id=current_user.store_id,
            actor_user_id=current_user.id,
            user_id=user_id,
            is_active=dto.is_active,
        )
    )


@router.put("/{user_id}/branches", response_model=UserBranchesResponseDTO)
async def update_user_branches(
    user_id: UUID,
    dto: UpdateUserBranchesDTO,
    current_user=Depends(require_permission(StorePermission.PEOPLE_MANAGE)),
    repo: UserRepository = Depends(get_user_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    """Sucursales donde trabaja un Encargado o Cajero (Fase 3c). Toma efecto en su
    próxima petición: el contexto se valida siempre contra la membresía."""
    branch_ids = await SetPersonBranchesUseCase(repo, membership_repo).execute(
        current_user.store_id, user_id, dto.branch_ids
    )
    return UserBranchesResponseDTO(branch_ids=branch_ids)
