from abc import ABC, abstractmethod
from datetime import datetime
from uuid import UUID

from src.domain.entities.billing_payment import BillingPayment


class IBillingPaymentRepository(ABC):
    @abstractmethod
    async def get_by_reference(self, store_id: UUID, reference: str) -> BillingPayment | None: ...

    @abstractmethod
    async def add_if_new(self, payment: BillingPayment) -> bool:
        """Guarda el pago; False si esa referencia ya estaba registrada para la tienda."""

    @abstractmethod
    async def get_by_id(self, payment_id: UUID) -> BillingPayment | None: ...

    @abstractmethod
    async def latest_confirmed(self, store_id: UUID) -> BillingPayment | None:
        """El ultimo pago no anulado de la tienda (el unico que se puede anular)."""

    @abstractmethod
    async def mark_voided(self, payment_id: UUID, *, by: UUID, by_email: str, reason: str, at: datetime) -> bool:
        """Marca el pago como anulado si seguia confirmado; False si ya no lo estaba."""

    @abstractmethod
    async def list_by_store(self, store_id: UUID, limit: int = 20) -> list[BillingPayment]: ...
