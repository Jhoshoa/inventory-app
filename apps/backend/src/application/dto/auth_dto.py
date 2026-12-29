import re
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from src.domain.entities.countries import resolve_store_locale

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_PASSWORD_RE = re.compile(r"^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':\"\\|,.<>\/?]).{8,}$")


def _check_password_strength(v: str) -> str:
    if not _PASSWORD_RE.match(v):
        raise ValueError(
            "Password debe tener al menos 8 caracteres, una mayúscula, "
            "una minúscula, un número y un carácter especial"
        )
    return v


class LoginDTO(BaseModel):
    email: str = Field(..., max_length=255)
    password: str = Field(..., min_length=6)

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        if not _EMAIL_RE.match(v):
            raise ValueError("Email inválido")
        # En minúsculas, como lo guarda Supabase y como llegan las invitaciones.
        return v.strip().lower()


class RegisterDTO(BaseModel):
    email: str = Field(..., max_length=255)
    password: str = Field(..., min_length=1)
    full_name: str = Field(..., min_length=1, max_length=100)
    store_name: str = Field(..., min_length=1, max_length=100)
    # País del negocio (ISO 3166, p. ej. "CL"). Sin país = Bolivia (apps viejas, móvil).
    country: str | None = Field(default=None, max_length=2)

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        if not _EMAIL_RE.match(v):
            raise ValueError("Email inválido")
        # En minúsculas, como lo guarda Supabase y como llegan las invitaciones.
        return v.strip().lower()

    @field_validator("country")
    @classmethod
    def validate_country(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        return resolve_store_locale(v).country  # ValueError("País no disponible") → 422

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        return _check_password_strength(v)


class ForgotPasswordDTO(BaseModel):
    email: str = Field(..., max_length=255)

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        if not _EMAIL_RE.match(v):
            raise ValueError("Email inválido")
        # En minúsculas, como lo guarda Supabase y como llegan las invitaciones.
        return v.strip().lower()


class ResetPasswordDTO(BaseModel):
    # access token de la sesion de recuperacion que Supabase entrega en el
    # enlace del correo (en el fragmento de la URL, nunca llega al servidor web).
    access_token: str = Field(..., min_length=20, max_length=4096)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        return _check_password_strength(v)


class MessageResponseDTO(BaseModel):
    message: str


class RefreshTokenDTO(BaseModel):
    refresh_token: str


class OAuthStartDTO(BaseModel):
    # Solo la app: a dónde vuelve Supabase después de Google (tutiendamiga://auth/callback).
    # Sin esto se vuelve a la web. El backend acepta solo direcciones conocidas.
    app_redirect: str | None = Field(default=None, max_length=300)


class OAuthCallbackDTO(BaseModel):
    code: str
    state: str | None = None
    # "app": la app solo deja entrar (v1). Una cuenta de Google sin tienda no crea una:
    # recibe 403 no_store y la app la manda a crear la tienda en la web.
    client: Literal["web", "app"] = "web"
    # País elegido en la página de registro antes de tocar "Crear con Google". Solo se usa
    # si esta cuenta crea una tienda nueva. Uno desconocido se ignora (Bolivia): el ingreso
    # con Google nunca falla por esto.
    country: str | None = Field(default=None, max_length=8)
    # Invitación desde la que se tocó "Continuar con Google": la persona se une a esa tienda
    # (si el correo de Google es el invitado) en vez de entrar a la suya o crear una.
    invite_token: str | None = Field(default=None, max_length=200)

    @field_validator("country")
    @classmethod
    def known_country_or_none(cls, v: str | None) -> str | None:
        if not v or not v.strip():
            return None
        try:
            return resolve_store_locale(v).country
        except ValueError:
            return None


class RegisterSuccessDTO(BaseModel):
    success: bool = True
    message: str


class AuthResponseDTO(BaseModel):
    access_token: str
    refresh_token: str
    user: dict


class CurrentUserDTO(BaseModel):
    id: UUID
    email: str
    store_id: UUID
    full_name: str | None = None
    role: str
    is_active: bool
    trial_expires_at: datetime | None = None
    days_until_trial_ends: int | None = None
    subscription_status: str = "trial"
    access_status: str = "active"
    # Días que quedan de gracia con el pago vencido (solo en past_due) y tienda exenta de
    # cobro: los usa el aviso del marco de la web, siempre al día (no el de la sesión).
    grace_days_remaining: int | None = None
    billing_exempt: bool = False
    # full | read_only | archived: lo que la tienda puede hacer (store_access.py).
    access_level: str = "full"
    # Por qué no es "full" (store_access.AccessReason); B2: "deletion_requested".
    access_reason: str = "ok"
    can_pay: bool = False
    read_only_since: datetime | None = None
    # Rol en la plataforma (admin | billing | support): la web muestra "Panel de plataforma".
    platform_role: str | None = None

    model_config = {"from_attributes": True}
