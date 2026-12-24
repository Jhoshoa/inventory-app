from datetime import datetime
from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel, Field


class UserRoleDTO(StrEnum):
    OWNER = "owner"
    # Fase 3c: solo con Multi-sucursal (la API lo revisa).
    MANAGER = "manager"
    CASHIER = "cashier"


class UserResponseDTO(BaseModel):
    id: UUID
    email: str
    store_id: UUID | None = None
    full_name: str | None = None
    role: str
    is_active: bool
    # Para "Último ingreso" en Usuarios y permisos.
    last_login_at: datetime | None = None
    # Fase 3c: sucursales donde trabaja (None = todas: el Dueño).
    branch_ids: list[UUID] | None = None

    model_config = {"from_attributes": True}


class UserListResponseDTO(BaseModel):
    items: list[UserResponseDTO]
    total: int
    limit: int
    offset: int


class UpdateUserRoleDTO(BaseModel):
    role: UserRoleDTO


class UpdateUserStatusDTO(BaseModel):
    is_active: bool


class UpdateUserBranchesDTO(BaseModel):
    branch_ids: list[UUID] = Field(min_length=1, max_length=50)


class UserBranchesResponseDTO(BaseModel):
    branch_ids: list[UUID]
