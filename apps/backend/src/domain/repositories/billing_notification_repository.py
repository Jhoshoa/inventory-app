from abc import ABC, abstractmethod
from contextlib import AbstractAsyncContextManager
from uuid import UUID


class IBillingNotificationRepository(ABC):
    @abstractmethod
    def reserve(self, store_id: UUID, kind: str, period: str) -> AbstractAsyncContextManager[bool]:
        """Aparta el aviso (store, kind, period). Entrega False si ya se envio.

        Si el bloque falla (no salio el correo), la reserva se deshace y el aviso
        se intenta de nuevo en la proxima corrida.
        """
