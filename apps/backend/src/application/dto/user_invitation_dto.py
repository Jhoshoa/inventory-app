import re
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from src.application.dto.user_dto import UserRoleDTO

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_PASSWORD_RE = re.compile(r"^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':\"\\|,.<>\/?]).{8,}$")


class InvitationStatusDTO(StrEnum):
    PENDING = "pending"
    ACCEPTED = "accepted"
    REVOKED = "revoked"
    EXPIRED = "expired"


class CreateUserInvitationDTO(BaseModel):
    email: str = Field(..., max_length=255)
    role: UserRoleDTO = UserRoleDTO.CASHIER
    # Fase 3c: dónde trabajará (Encargado o Cajero). Sin elegir: la Principal.
    branch_ids: list[UUID] | None = Field(default=None, max_length=50)

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        if not _EMAIL_RE.match(v):
            raise ValueError("Email inválido")
        return v.lower()


class UserInvitationResponseDTO(BaseModel):
    id: UUID
    store_id: UUID
    email: str
    role: str
    status: str
    expires_at: datetime
    invited_by_user_id: UUID
    accepted_by_user_id: UUID | None = None
    created_at: datetime | None = None
    accepted_at: datetime | None = None
    revoked_at: datetime | None = None
    last_sent_at: datetime | None = None
    send_count: int = 0
    # Fase 3c: sucursales de la invitación (vacía = la Principal o, para el Dueño, todas).
    branch_ids: list[UUID] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class UserInvitationCreatedDTO(UserInvitationResponseDTO):
    dev_invite_url: str | None = None


class UserInvitationListResponseDTO(BaseModel):
    items: list[UserInvitationResponseDTO]
    total: int
    limit: int
    offset: int


class UserInvitationPreviewDTO(BaseModel):
    email: str
    store_name: str
    role: str
    status: str
    expires_at: datetime
    invited_by_name: str | None = None
    existing_account: bool = False


class AcceptInvitationAsMemberDTO(BaseModel):
    token: str = Field(..., min_length=1, max_length=200)


class AcceptInvitationWithPasswordDTO(BaseModel):
    """Aceptar con la contraseña de la cuenta que ya tiene (sin entrar antes)."""

    token: str = Field(..., min_length=1, max_length=200)
    password: str = Field(..., min_length=1, max_length=200)


class AcceptUserInvitationDTO(BaseModel):
    token: str = Field(..., min_length=1)
    full_name: str = Field(..., min_length=1, max_length=100)
    password: str = Field(..., min_length=1)

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        if not _PASSWORD_RE.match(v):
            raise ValueError(
                "Password debe tener al menos 8 caracteres, una mayúscula, "
                "una minúscula, un número y un carácter especial"
            )
        return v
