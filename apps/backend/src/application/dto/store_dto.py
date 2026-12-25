import re
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from src.domain.entities.product_batch import DEFAULT_ALERT_DAYS, MAX_ALERT_DAYS

from src.application.dto.storefront_settings_dto import StorefrontSettingsDTO
from src.domain.entities.store_permissions import CASHIER_GRANTABLE, clean_cashier_permissions
from src.domain.value_objects.phone import normalize_phone

_SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])?$")
_HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


class StoreUpdateDTO(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    address: str | None = Field(default=None, max_length=255)
    phone: str | None = Field(default=None, max_length=30)
    allow_percentage_discount: bool | None = None
    max_percentage_discount: Decimal | None = Field(default=None, ge=0, le=100)
    allow_manual_discount: bool | None = None
    max_manual_discount_amount: Decimal | None = Field(default=None, ge=0)
    allow_cashier_discount_override: bool | None = None
    # Permisos extra del Cajero (lista completa: reemplaza la anterior). Hoy solo
    # "sales.void_own": anular sus propias ventas del día de caja abierto.
    cashier_permissions: list[str] | None = Field(default=None, max_length=10)
    # Aviso de vencimiento por defecto para los lotes nuevos.
    default_alert_days: int | None = Field(default=None, ge=0, le=MAX_ALERT_DAYS)
    storefront_enabled: bool | None = None
    storefront_slug: str | None = Field(default=None, min_length=3, max_length=60)
    storefront_color_primary: str | None = None
    storefront_color_secondary: str | None = None
    storefront_description: str | None = Field(default=None, max_length=280)
    storefront_whatsapp: str | None = Field(default=None, max_length=30)
    storefront_payment_instructions: str | None = Field(default=None, max_length=280)
    # Reemplaza todos los ajustes del catalogo de una vez (el formulario los manda completos).
    storefront_settings: StorefrontSettingsDTO | None = None

    @field_validator("cashier_permissions")
    @classmethod
    def validate_cashier_permissions(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return None
        allowed = {permission.value for permission in CASHIER_GRANTABLE}
        unknown = sorted(set(v) - allowed)
        if unknown:
            raise ValueError(f"Permiso que no se le puede dar al cajero: {', '.join(unknown)}")
        return clean_cashier_permissions(v)

    @field_validator("phone", "storefront_whatsapp")
    @classmethod
    def validate_phone(cls, v: str | None) -> str | None:
        # Se guardan solo los digitos con codigo de pais (wa.me lo necesita;
        # sin codigo se asume Bolivia). "" sigue significando "borrar".
        if v is None or v.strip() == "":
            return v
        return normalize_phone(v)

    @field_validator("storefront_slug")
    @classmethod
    def validate_slug(cls, v: str | None) -> str | None:
        if v is None:
            return v
        if not _SLUG_RE.match(v):
            raise ValueError(
                "El slug solo puede tener minúsculas, números y guiones, sin empezar ni terminar en guion"
            )
        return v

    @field_validator("storefront_color_primary", "storefront_color_secondary")
    @classmethod
    def validate_hex_color(cls, v: str | None) -> str | None:
        # "" pasa sin tocar (se interpreta como "borrar" en el use case, igual
        # que address/phone) — solo se valida el formato cuando trae un valor.
        if v is None or v == "":
            return v
        if not _HEX_COLOR_RE.match(v):
            raise ValueError("El color debe ser un hex válido, ej. #2563EB")
        return v


class StoreResponseDTO(BaseModel):
    id: UUID
    name: str
    address: str | None = None
    phone: str | None = None
    is_active: bool
    # Se cambian en Configuración → "País y moneda" (PATCH /store/locale), no aquí.
    timezone: str = "America/La_Paz"
    country: str = "BO"
    currency: str = "BOB"
    locale: str = "es-BO"
    allow_percentage_discount: bool = False
    max_percentage_discount: Decimal = Decimal(0)
    allow_manual_discount: bool = False
    max_manual_discount_amount: Decimal = Decimal(0)
    allow_cashier_discount_override: bool = False
    cashier_permissions: list[str] = Field(default_factory=list)
    default_alert_days: int = DEFAULT_ALERT_DAYS
    storefront_enabled: bool = False
    storefront_slug: str | None = None
    storefront_tier: str = "none"
    storefront_logo_url: str | None = None
    storefront_banner_url: str | None = None
    storefront_color_primary: str | None = None
    storefront_color_secondary: str | None = None
    storefront_description: str | None = None
    storefront_whatsapp: str | None = None
    storefront_payment_qr_url: str | None = None
    storefront_payment_instructions: str | None = None
    storefront_settings: StorefrontSettingsDTO = Field(default_factory=StorefrontSettingsDTO)

    model_config = {"from_attributes": True}

    @field_validator("storefront_settings", mode="before")
    @classmethod
    def default_settings(cls, v: object) -> object:
        # NULL en la base (tienda que nunca guardo ajustes) = valores por defecto.
        if v is None:
            return {}
        try:
            return StorefrontSettingsDTO.model_validate(v)
        except ValueError:
            return {}


class StoreLocaleUpdateDTO(BaseModel):
    """Configuración → "País y moneda". Sin moneda o zona, se usan las del país."""

    country: str = Field(..., min_length=2, max_length=2)
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    timezone: str | None = Field(default=None, min_length=3, max_length=64)


class CountryOptionDTO(BaseModel):
    code: str
    name: str
    currency: str
    currencies: list[str]
    locale: str
    timezones: list[str]
    phone_prefix: str
    tax_id_label: str


class CurrencyOptionDTO(BaseModel):
    code: str
    name: str
    decimals: int


class StoreLocaleResponseDTO(BaseModel):
    country: str
    currency: str
    locale: str
    timezone: str
    # Ya abrió una caja o vendió: la moneda no se puede cambiar (D-I3).
    currency_locked: bool
    # Hay una caja abierta: la zona horaria no se puede cambiar hasta cerrarla.
    timezone_locked: bool
    countries: list[CountryOptionDTO]
    currencies: list[CurrencyOptionDTO]
