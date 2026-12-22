"""Bandeja "Por cobrar" (PLAN.md §6.4)."""

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from src.application.exceptions import ConflictError, NotFoundError
from src.domain.entities.payment_request import REQUEST_DISMISSED, REQUEST_OPEN
from src.domain.repositories.billing_payment_repository import IBillingPaymentRepository
from src.domain.repositories.payment_request_repository import IPaymentRequestRepository
from src.domain.repositories.store_repository import IStoreRepository


@dataclass
class PaymentRequestItem:
    id: UUID
    store_id: UUID
    store_name: str
    requested_by_email: str
    requested_at: datetime
    status: str
    subscription_status: str
    access_level: str
    next_billing_date: datetime | None
    # Monto sugerido por mes: el del ultimo pago confirmado (los planes con
    # precio llegan en la Fase A2).
    suggested_monthly_amount: Decimal | None
    note: str | None = None


def monthly_amount(amount: Decimal, months: int) -> Decimal:
    return (amount / max(months, 1)).quantize(Decimal("0.01"))


class ListPaymentRequestsUseCase:
    def __init__(
        self,
        request_repo: IPaymentRequestRepository,
        store_repo: IStoreRepository,
        payment_repo: IBillingPaymentRepository,
    ):
        self._requests = request_repo
        self._stores = store_repo
        self._payments = payment_repo

    async def execute(self, status: str | None = REQUEST_OPEN, limit: int = 100) -> list[PaymentRequestItem]:
        items: list[PaymentRequestItem] = []
        for request in await self._requests.list(status=status, limit=limit):
            store = await self._stores.get_by_id(request.store_id)
            if store is None:
                continue
            last = await self._payments.latest_confirmed(store.id)
            items.append(
                PaymentRequestItem(
                    id=request.id,
                    store_id=store.id,
                    store_name=store.name,
                    requested_by_email=request.requested_by_email,
                    requested_at=request.requested_at,
                    status=request.status,
                    subscription_status=store.subscription_status,
                    access_level=store.access().level.value,
                    next_billing_date=store.next_billing_date,
                    suggested_monthly_amount=monthly_amount(last.amount, last.months) if last else None,
                    note=request.note,
                )
            )
        return items


class DismissPaymentRequestUseCase:
    def __init__(self, request_repo: IPaymentRequestRepository):
        self._requests = request_repo

    async def execute(self, request_id: UUID, *, by: UUID, note: str):
        request = await self._requests.get_by_id(request_id)
        if request is None:
            raise NotFoundError("Solicitud no encontrada")
        if request.status != REQUEST_OPEN or not await self._requests.close(
            request_id, status=REQUEST_DISMISSED, by=by, note=note, payment_id=None
        ):
            raise ConflictError("La solicitud ya estaba cerrada")
        return request
