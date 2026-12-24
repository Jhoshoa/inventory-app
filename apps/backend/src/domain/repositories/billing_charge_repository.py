from abc import ABC, abstractmethod
from datetime import datetime
from uuid import UUID

from src.domain.entities.billing_charge import BillingCharge, LedgerPayment


class IBillingChargeRepository(ABC):
    @abstractmethod
    async def add_if_new(self, charge: BillingCharge) -> bool:
        """Guarda el cargo con sus líneas. False si ya existe uno igual (misma clave o el mismo
        período vigente): un doble toque no cobra dos veces."""

    @abstractmethod
    async def get(self, charge_id: UUID) -> BillingCharge | None: ...

    @abstractmethod
    async def list_by_store(self, store_id: UUID, limit: int = 100) -> list[BillingCharge]: ...

    @abstractmethod
    async def void(self, charge_id: UUID, *, reason: str, at: datetime) -> bool: ...

    @abstractmethod
    async def void_for_payment(self, payment_id: UUID, *, reason: str, at: datetime) -> int: ...

    @abstractmethod
    async def ledger_payments(self, store_id: UUID) -> list[LedgerPayment]:
        """Pagos confirmados que entran en la cuenta (los de antes de 5b no)."""
