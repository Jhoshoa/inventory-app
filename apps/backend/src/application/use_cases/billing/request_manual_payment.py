import logging
from dataclasses import dataclass
from uuid import UUID

from src.application.exceptions import NotFoundError
from src.application.ports.email_sender import IEmailSender
from src.domain.entities.payment_request import PaymentRequest
from src.domain.entities.platform_access import PlatformPermission, permissions_for
from src.domain.repositories.payment_request_repository import IPaymentRequestRepository
from src.domain.repositories.user_repository import IUserRepository
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.repositories.billing_audit_log_repository import (
    IBillingAuditLogRepository,
)
from src.domain.repositories.store_repository import IStoreRepository

logger = logging.getLogger(__name__)


@dataclass
class RequestManualPaymentInput:
    store_id: UUID
    requested_by: UUID
    requested_by_email: str


@dataclass
class RequestManualPaymentResult:
    store_name: str
    billing_email: str | None
    billing_nit: str | None
    billing_razon_social: str | None
    subscription_status: str
    # Hay una solicitud abierta para el personal (nueva o de antes).
    request_open: bool = False


class RequestManualPaymentUseCase:
    """Registra en la auditoria que el owner pidio coordinar un pago manual.

    No cobra nada por si solo (todavia no hay pasarela de pago integrada, ver
    docs/mejoras/02-facturacion-real-y-facturacion-electronica-sin.md). El
    frontend usa el resultado para abrir un chat de WhatsApp prellenado con
    los datos de la tienda, y este registro deja trazabilidad de quien pidio
    que se le cobre y cuando.
    """

    def __init__(
        self,
        store_repo: IStoreRepository,
        audit_repo: IBillingAuditLogRepository,
        request_repo: IPaymentRequestRepository | None = None,
        user_repo: IUserRepository | None = None,
        email_sender: IEmailSender | None = None,
    ):
        self._store_repo = store_repo
        self._audit_repo = audit_repo
        self._request_repo = request_repo
        self._user_repo = user_repo
        self._email_sender = email_sender

    async def execute(self, data: RequestManualPaymentInput) -> RequestManualPaymentResult:
        store = await self._store_repo.get_by_id(data.store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")

        entry = BillingAuditLogEntry.create(
            store_id=store.id,
            changed_by=data.requested_by,
            changed_by_email=data.requested_by_email,
            reason="payment_requested",
            new_values={"subscription_status": store.subscription_status},
        )
        await self._audit_repo.save(entry)

        request_open = False
        if self._request_repo is not None and not store.billing_exempt:
            created = await self._request_repo.add_if_none_open(
                PaymentRequest(
                    store_id=store.id, requested_by=data.requested_by, requested_by_email=data.requested_by_email
                )
            )
            request_open = True
            if created:
                # Un correo por solicitud: tocar "Pagar ahora" otra vez no lo repite.
                await self._notify_staff(store.name, data.requested_by_email)

        return RequestManualPaymentResult(
            request_open=request_open,
            store_name=store.name,
            billing_email=store.billing_email,
            billing_nit=store.billing_nit,
            billing_razon_social=store.billing_razon_social,
            subscription_status=store.subscription_status,
        )

    async def _notify_staff(self, store_name: str, requested_by: str) -> None:
        if self._user_repo is None or self._email_sender is None:
            return
        try:
            staff = await self._user_repo.list_platform_staff()
            for person in staff:
                if PlatformPermission.PAYMENTS_RECORD in permissions_for(person.platform_role):
                    await self._email_sender.send_payment_request(
                        to_email=person.email, store_name=store_name, requested_by=requested_by
                    )
        except Exception:
            # Si el correo falla, la solicitud queda igual en la bandeja.
            logger.exception("No se pudo avisar al personal que %s pidio pagar", store_name)
