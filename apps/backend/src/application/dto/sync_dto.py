from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field


class SyncEntity(StrEnum):
    PRODUCT = "product"
    SALE = "sale"
    STOCK_MOVEMENT = "stock_movement"


class SyncOperation(StrEnum):
    UPSERT = "upsert"
    DELETE = "delete"
    CREATE = "create"


class SyncResultStatus(StrEnum):
    ACCEPTED = "accepted"
    DUPLICATE = "duplicate"
    REJECTED = "rejected"
    CONFLICT = "conflict"
    # Venta guardada en el servidor sin aplicar (tienda en consulta); se
    # aplica al reactivar. El celular no debe descartarla.
    HELD = "held"


class SyncErrorDTO(BaseModel):
    code: str
    detail: str


class SyncChangeDTO(BaseModel):
    client_change_id: str = Field(..., min_length=1, max_length=120)
    entity: SyncEntity
    operation: SyncOperation
    entity_id: UUID
    client_created_at: datetime
    payload: dict[str, Any] = Field(default_factory=dict)


# Por envío. Los clientes mandan de a 200 (engine.ts); 1000 deja margen a versiones viejas
# de la app, que mandaban todo junto, sin aceptar lotes sin fin.
MAX_PUSH_CHANGES = 1000


class SyncPushDTO(BaseModel):
    device_id: str = Field(..., min_length=1, max_length=100)
    changes: list[SyncChangeDTO] = Field(..., min_length=1, max_length=MAX_PUSH_CHANGES)


class SyncChangeResultDTO(BaseModel):
    client_change_id: str
    entity: SyncEntity
    operation: SyncOperation
    entity_id: UUID
    status: SyncResultStatus
    server_version: int | None = None
    server_updated_at: datetime | None = None
    error: SyncErrorDTO | None = None


class SyncPushResponseDTO(BaseModel):
    results: list[SyncChangeResultDTO]
    server_time: datetime


class SyncPullDTO(BaseModel):
    device_id: str = Field(..., min_length=1, max_length=100)
    since: datetime
    # Qué bajar. La web y la app solo usan el catálogo (`["product"]`): sin ventas ni
    # movimientos, la primera descarga es mucho más chica. Sin el campo (apps viejas), todo.
    entities: list[SyncEntity] | None = Field(default=None, max_length=3)


class SyncPullChangeDTO(BaseModel):
    entity: SyncEntity
    operation: SyncOperation
    entity_id: UUID
    server_version: int | None = None
    server_updated_at: datetime
    payload: dict[str, Any]


class SyncPullResponseDTO(BaseModel):
    changes: list[SyncPullChangeDTO]
    server_time: datetime


class ProductSyncPayloadDTO(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    price: Decimal = Field(..., gt=0)
    # Fase 1d: el catálogo viaja sin stock (el stock va con stock_movement.create).
    # Sin el campo no se toca el stock (antes lo ponía en 0); un producto nuevo empieza
    # en 0. Una app anterior que lo manda: se convierte en un cambio (+/−) registrado.
    stock: int | None = Field(default=None, ge=0)
    category: str | None = None
    min_stock: int = Field(default=1, ge=0)
    unit: str = "unidad"
    sku: str | None = None
    cost_price: Decimal | None = None
    photo_url: str | None = None
    qr_code: str | None = None


class SaleItemSyncPayloadDTO(BaseModel):
    product_id: UUID
    quantity: int = Field(..., gt=0)


class SaleSyncPayloadDTO(BaseModel):
    payment_method: str = "efectivo"
    customer_name: str | None = Field(default=None, max_length=100)
    items: list[SaleItemSyncPayloadDTO] = Field(..., min_length=1)
    created_at: datetime | None = None
    discount_type: str | None = None
    discount_value: Decimal = Field(default=Decimal(0), ge=0)
    discount_source_override: str | None = None
    # Quién hizo la venta en el equipo (Fase 1c). Si es otra persona del negocio que la
    # que la envía, la venta queda a su nombre y se guarda quién la envió (synced_by).
    sold_by_user_id: UUID | None = None


class StockMovementSyncPayloadDTO(BaseModel):
    product_id: UUID
    quantity_delta: int
    # Fase 1d: la sucursal del cambio. Si viene, tiene que ser la del envío (X-Branch-Id).
    branch_id: UUID | None = None
    movement_type: str = Field(default="manual_adjustment", max_length=40)
    reason: str | None = Field(default=None, max_length=120)
    created_at: datetime | None = None
