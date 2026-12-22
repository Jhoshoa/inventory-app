from abc import ABC, abstractmethod
from uuid import UUID

from src.domain.entities.billing_payment import BillingPayment


class IBillingPaymentRepository(ABC):
    @abstractmethod
    async def get_by_reference(self, store_id: UUID, reference: str) -> BillingPayment | None: ...

    @abstractmethod
    async def add_if_new(self, payment: BillingPayment) -> bool:
        """Guarda el pago; False si esa referencia ya estaba registrada para la tienda."""

    @abstractmethod
    async def list_by_store(self, store_id: UUID, limit: int = 20) -> list[BillingPayment]: ...
