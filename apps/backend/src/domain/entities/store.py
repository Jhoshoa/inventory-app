from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from src.config.settings import settings
from src.domain.entities.store_access import StoreAccess, evaluate_store_access, grace_deadline



@dataclass
class Store:
    id: UUID
    name: str
    address: str | None = None
    phone: str | None = None
    is_active: bool = True
    timezone: str = "America/La_Paz"
    # Plan Internacional (I1): país, moneda y formato de números del negocio.
    country: str = "BO"
    currency: str = "BOB"
    locale: str = "es-BO"
    first_business_date: date | None = None
    trial_expires_at: datetime | None = None
    access_status: str = "active"
    suspended_at: datetime | None = None
    archived_at: datetime | None = None
    # Fase B2. Solo se leen aquí: los escribe StoreRepository.set_deletion_* (no `save`).
    deletion_requested_at: datetime | None = None
    deleted_at: datetime | None = None
    read_only_since: datetime | None = None
    subscription_status: str = "trial"
    next_billing_date: datetime | None = None
    grace_period_started_at: datetime | None = None
    grace_ends_at: datetime | None = None
    subscription_started_at: datetime | None = None
    billing_email: str | None = None
    billing_nit: str | None = None
    billing_razon_social: str | None = None
    # Sin cobro (p. ej. la tienda del dueno de la plataforma). Reemplaza el 2099.
    billing_exempt: bool = False
    billing_exempt_reason: str | None = None
    # Plan y precio especial (PLAN de plataforma §6.6). Sin precio especial paga el del plan.
    plan_code: str = "standard"
    custom_price: Decimal | None = None
    custom_price_reason: str | None = None
    allow_percentage_discount: bool = False
    max_percentage_discount: Decimal = Decimal(0)
    allow_manual_discount: bool = False
    max_manual_discount_amount: Decimal = Decimal(0)
    allow_cashier_discount_override: bool = False
    # Permisos extra del Cajero que dio el dueño (p. ej. "sales.void_own").
    cashier_permissions: list[str] = field(default_factory=list)
    default_alert_days: int = 5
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
    # Ajustes del catalogo sin columna propia (anuncio, horario, redes...).
    # Se validan en StorefrontSettingsDTO antes de guardarse.
    storefront_settings: dict[str, Any] | None = None

    @staticmethod
    def create(name: str, address: str | None = None, phone: str | None = None) -> "Store":
        return Store(id=uuid4(), name=name, address=address, phone=phone)

    @property
    def is_trial_active(self) -> bool:
        if self.subscription_status != "trial":
            return False
        if self.trial_expires_at is None:
            return True
        return datetime.now(UTC) < self.trial_expires_at

    @property
    def days_until_trial_ends(self) -> int | None:
        if self.subscription_status != "trial" or self.trial_expires_at is None:
            return None
        remaining = (self.trial_expires_at - datetime.now(UTC)).days
        return max(remaining, 0)

    @property
    def should_warn_trial_ending(self) -> bool:
        if self.subscription_status != "trial":
            return False
        if self.trial_expires_at is None:
            return False
        remaining = self.days_until_trial_ends
        if remaining is None:
            return False
        return 0 < remaining <= settings.TRIAL_WARN_DAYS

    @property
    def days_until_next_billing(self) -> int | None:
        if self.next_billing_date is None:
            return None
        remaining = (self.next_billing_date - datetime.now(UTC)).days
        return max(remaining, 0)

    @property
    def grace_deadline(self) -> datetime | None:
        """Cuando termina la gracia por pago vencido (con la extension del admin)."""
        if self.subscription_status != "past_due":
            return None
        return grace_deadline(self)

    @property
    def grace_days_remaining(self) -> int | None:
        deadline = self.grace_deadline
        if deadline is None:
            return None
        remaining = deadline - datetime.now(UTC)
        return max(remaining.days + (1 if remaining.seconds else 0), 0)

    def access(self, now: datetime | None = None) -> StoreAccess:
        """Nivel de acceso por la suscripcion (ver store_access.py)."""
        return evaluate_store_access(self, now)

    @property
    def is_access_restricted(self) -> bool:
        return not self.access().is_full

    @staticmethod
    def calculate_trial_expiry() -> datetime:
        return datetime.now(UTC) + timedelta(days=settings.TRIAL_DAYS)
