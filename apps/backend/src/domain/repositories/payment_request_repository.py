from abc import ABC, abstractmethod
from uuid import UUID

from src.domain.entities.payment_request import PaymentRequest


class IPaymentRequestRepository(ABC):
    @abstractmethod
    async def open_for_store(self, store_id: UUID) -> PaymentRequest | None: ...

    @abstractmethod
    async def add_if_none_open(self, request: PaymentRequest) -> bool:
        """Guarda la solicitud; False si la tienda ya tenia una abierta."""

    @abstractmethod
    async def get_by_id(self, request_id: UUID) -> PaymentRequest | None: ...

    @abstractmethod
    async def close(
        self, request_id: UUID, *, status: str, by: UUID | None, note: str | None, payment_id: UUID | None
    ) -> bool:
        """Cierra la solicitud si seguia abierta."""

    @abstractmethod
    async def list(self, *, status: str | None = None, limit: int = 100) -> list[PaymentRequest]: ...
