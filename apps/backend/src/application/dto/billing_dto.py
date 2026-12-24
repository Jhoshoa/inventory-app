from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class PriceLineDTO(BaseModel):
    kind: str
    concept: str
    quantity: int
    unit_price: str
    amount: str


class PendingChargeDTO(BaseModel):
    id: str
    concept: str
    amount: str
    remaining: str
    created_at: str
    lines: list[PriceLineDTO] = []


class BillingStatusResponse(BaseModel):
    subscription_status: str
    access_status: str
    trial_expires_at: str | None = None
    days_until_trial_ends: int | None = None
    next_billing_date: str | None = None
    days_until_next_billing: int | None = None
    grace_days_remaining: int | None = None
    is_trial: bool
    is_expired: bool
    should_warn: bool
    # Modo consulta (PLAN.md §10): lo que la tienda puede hacer y hasta cuando.
    access_level: str = "full"
    grace_ends_at: str | None = None
    read_only_since: str | None = None
    # Sin cobro: la web muestra "Sin cobro" en lugar de fechas.
    billing_exempt: bool = False
    # Fase 5a: lo que paga al mes, en líneas (plan, promoción o precio especial, sucursales extra).
    plan_name: str | None = None
    monthly_amount: str | None = None
    price_source: str | None = None
    price_lines: list[PriceLineDTO] = []
    active_branches: int = 1
    balance: str = "0.00"
    pending_charges: list[PendingChargeDTO] = []


class RecordPaymentRequest(BaseModel):
    reference: str = Field(min_length=3, max_length=120)
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    currency: str = Field(default="BOB", min_length=3, max_length=3)
    months: int = Field(default=1, ge=1, le=12)
    paid_at: datetime | None = None
    method: Literal["qr", "transfer", "cash", "other"] | None = None
    # Nota interna (p. ej. por que el monto no coincide). El dueno no la ve.
    internal_note: str | None = Field(default=None, max_length=500)


class RecordPaymentResponse(BaseModel):
    already_applied: bool
    next_billing_date: datetime | None = None
    held_sales_applied: int = 0


class ExtendGraceRequest(BaseModel):
    days: int = Field(ge=1, le=60)
    reason: str = Field(min_length=3, max_length=500)


class ExtendGraceResponse(BaseModel):
    grace_ends_at: datetime


class UpdateBillingRequest(BaseModel):
    subscription_status: Literal["trial", "active", "past_due", "expired"] | None = None
    next_billing_date: datetime | None = None
    billing_email: str | None = None
    billing_nit: str | None = None
    billing_razon_social: str | None = None
    reason: str = Field(min_length=3, max_length=500)


class CheckoutResponse(BaseModel):
    store_name: str
    billing_email: str | None = None
    billing_nit: str | None = None
    billing_razon_social: str | None = None
    subscription_status: str
    # El personal ya tiene la solicitud en su bandeja "Por cobrar".
    request_open: bool = False


class BillingHistoryEntryResponse(BaseModel):
    """Una linea del historial del dueno: sin motivos libres ni correos del personal."""

    id: UUID
    kind: str
    actor: Literal["store", "team", "system"]
    created_at: datetime
    details: dict = Field(default_factory=dict)

    model_config = {"from_attributes": True}


class BillingHistoryResponse(BaseModel):
    items: list[BillingHistoryEntryResponse]
