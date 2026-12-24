"""Transferencia de stock entre sucursales (plan de sucursales §6.6 y §14.11, Fase 4a)."""

from dataclasses import dataclass, field
from datetime import date, datetime
from enum import StrEnum
from uuid import UUID

# Una transferencia es una transacción: un tope evita una petición que bloquee demasiadas
# filas de stock a la vez (y un documento que nadie puede revisar al recibir).
MAX_TRANSFER_ITEMS = 300
MAX_ITEM_QUANTITY = 100_000


class TransferStatus(StrEnum):
    DRAFT = "draft"
    SENT = "sent"
    RECEIVED = "received"
    CANCELLED = "cancelled"


class DifferenceReason(StrEnum):
    MISSING = "missing"
    DAMAGED = "damaged"
    OTHER = "other"


@dataclass
class TransferItemBatch:
    """Parte de un producto que salió de un lote del origen (con su fecha)."""

    source_batch_id: UUID
    expires_on: date
    alert_days: int
    quantity: int


@dataclass
class TransferItem:
    product_id: UUID
    quantity: int
    product_name: str = ""
    sku: str | None = None
    unit: str | None = None
    quantity_received: int | None = None
    difference_reason: str | None = None
    batches: list[TransferItemBatch] = field(default_factory=list)

    @property
    def untracked_quantity(self) -> int:
        """Lo que salió del stock "sin lote"."""
        return self.quantity - sum(batch.quantity for batch in self.batches)


@dataclass
class StockTransfer:
    id: UUID
    store_id: UUID
    number: int
    from_branch_id: UUID
    to_branch_id: UUID
    status: TransferStatus
    items: list[TransferItem]
    created_at: datetime
    note: str | None = None
    from_branch_name: str = ""
    to_branch_name: str = ""
    created_by_user_id: UUID | None = None
    sent_by_user_id: UUID | None = None
    sent_at: datetime | None = None
    received_by_user_id: UUID | None = None
    received_at: datetime | None = None
    cancelled_by_user_id: UUID | None = None
    cancelled_at: datetime | None = None
    # Nombres de quien hizo cada paso (para el detalle).
    people: dict[UUID, str] = field(default_factory=dict)
    # En las listas no se cargan los productos: solo cuántos son y cuántas unidades.
    item_count: int | None = None
    unit_total: int | None = None
    # Unidades que no llegaron (solo listas; en el detalle sale de cada producto).
    missing_total: int | None = None

    @property
    def code(self) -> str:
        return transfer_code(self.number)

    @property
    def products(self) -> int:
        return len(self.items) if self.item_count is None else self.item_count

    @property
    def missing(self) -> int:
        if self.missing_total is not None:
            return self.missing_total
        return sum(item.quantity - item.quantity_received for item in self.items if item.quantity_received is not None)

    @property
    def units(self) -> int:
        return sum(item.quantity for item in self.items) if self.unit_total is None else self.unit_total


@dataclass(frozen=True)
class TransferSummary:
    """Para Inicio: qué espera a esta sucursal."""

    incoming: int = 0
    outgoing: int = 0
    drafts: int = 0


def transfer_code(number: int) -> str:
    return f"T-{number:04d}"


def allocate_loss(item: TransferItem, missing: int) -> dict[UUID, int]:
    """Cuánto llega de cada lote cuando faltan `missing` unidades (§6.6 v2): la pérdida
    sale primero de la parte "sin lote" y después del lote que vence **más tarde**.

    Devuelve {source_batch_id: unidades que llegan}; lo que no está en el resultado llega
    como stock sin lote (`item.untracked_quantity` menos su parte de la pérdida)."""
    arriving = {batch.source_batch_id: batch.quantity for batch in item.batches}
    pending = max(0, missing - item.untracked_quantity)
    for batch in sorted(item.batches, key=lambda b: (b.expires_on, str(b.source_batch_id)), reverse=True):
        if pending == 0:
            break
        taken = min(pending, arriving[batch.source_batch_id])
        arriving[batch.source_batch_id] -= taken
        pending -= taken
    return arriving
