from decimal import Decimal
from abc import ABC, abstractmethod
from datetime import date, datetime
from uuid import UUID

from src.domain.entities.store import Store


class IStoreRepository(ABC):
    @abstractmethod
    async def save(self, store: Store) -> Store: ...

    @abstractmethod
    async def get_by_id(self, store_id: UUID) -> Store | None: ...

    @abstractmethod
    async def get_by_storefront_slug(self, slug: str) -> Store | None: ...

    @abstractmethod
    async def storefront_slug_exists(self, slug: str, exclude_store_id: UUID | None = None) -> bool: ...

    @abstractmethod
    async def set_first_business_date(self, store_id: UUID, first_business_date: date) -> None: ...

    async def lock_for_locale_change(self, store_id: UUID) -> tuple[Store, bool] | None:
        """La tienda con su fila bloqueada hasta el fin de la transacción, y si ya vendió.
        Abrir la primera caja escribe esa fila, así no se cruza con un cambio de moneda."""
        ...

    async def set_locale(self, store_id: UUID, country: str, currency: str, locale: str, timezone: str) -> None: ...

    @abstractmethod
    async def list_by_expired_trial(self, cutoff: datetime) -> list[Store]: ...

    @abstractmethod
    async def list_by_past_due_expired(self, cutoff: datetime) -> list[Store]: ...

    @abstractmethod
    async def list_past_due(self) -> list[Store]: ...

    @abstractmethod
    async def list_for_billing_notices(self) -> list[Store]: ...

    @abstractmethod
    async def list_overdue_active(self, now: datetime) -> list[Store]: ...

    @abstractmethod
    async def update_access_status(self, store_id: UUID, access_status: str) -> None: ...

    @abstractmethod
    async def mark_read_only_since(self, store_id: UUID, since: datetime) -> None: ...

    @abstractmethod
    async def batch_update_expired(
        self,
        store_ids: list[UUID],
        access_status: str,
        subscription_status: str,
    ) -> None: ...

    @abstractmethod
    async def list_by_suspended_before(self, cutoff: datetime) -> list[Store]: ...

    @abstractmethod
    async def batch_archive(self, store_ids: list[UUID]) -> None: ...

    @abstractmethod
    async def restore_billing_state(self, store_id: UUID, state: dict) -> None:
        """state: subscription_status, access_status, is_active y fechas (billing_state.py)."""

    @abstractmethod
    async def set_billing_exempt(
        self,
        store_id: UUID,
        *,
        exempt: bool,
        reason: str | None,
        next_billing_date: datetime | None,
    ) -> None: ...

    @abstractmethod
    async def set_plan(
        self,
        store_id: UUID,
        *,
        plan_code: str,
        custom_price: Decimal | None,
        custom_price_reason: str | None,
    ) -> None: ...

    @abstractmethod
    async def keep_price(self, plan_code: str, price: Decimal, reason: str) -> list[UUID]:
        """Deja el precio de antes como precio especial a las tiendas actuales del plan."""

    @abstractmethod
    async def set_trial_end(self, store_id: UUID, trial_expires_at: datetime) -> None:
        """Cambia el fin de la prueba (Corregir vencimiento, Planes v2 §3.1)."""

    @abstractmethod
    async def update_subscription(
        self,
        store_id: UUID,
        *,
        subscription_status: str | None = None,
        next_billing_date: datetime | None = None,
        grace_period_started_at: datetime | None = None,
        grace_ends_at: datetime | None = None,
        clear_grace_period: bool = False,
        billing_email: str | None = None,
        billing_nit: str | None = None,
        billing_razon_social: str | None = None,
    ) -> None: ...
