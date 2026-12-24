"""Transferencias de stock entre sucursales (plan de sucursales §6.6, §11 y §14.11, Fase 4a).

- Ver: quien puede enviar o recibir. Listas por la sucursal de la petición.
- Crear, editar, enviar: `transfers.send` y la función Transferencias (incluida en
  Multi-sucursal, D-B7).
- Cancelar: `transfers.send`; **recibir**: `transfers.receive` (el cajero, si el dueño se
  lo dio). Las dos se pueden siempre, aunque se quite la función: lo que está en camino
  tiene que llegar o volver (§6.10).
"""

from datetime import date, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from src.application.exceptions import ConflictError, ForbiddenError
from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.application.use_cases.branches.store_feature import included_feature_active
from src.application.use_cases.transfers.manage_transfers import (
    NO_BRANCH,
    Actor,
    Line,
    ManageTransfersUseCase,
    ReceivedLine,
)
from src.domain.entities.stock_transfer import MAX_ITEM_QUANTITY, MAX_TRANSFER_ITEMS, StockTransfer
from src.domain.entities.store_permissions import StorePermission, can_with_grants
from src.infrastructure.database.repositories.branch_repository import BranchRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.product_repository import ProductRepository
from src.infrastructure.database.repositories.stock_transfer_repository import StockTransferRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation.branch_guard import branch_read_only
from src.presentation.dependencies import (
    get_branch_repo,
    get_plan_repo,
    get_product_repo,
    get_stock_transfer_repo,
    get_store_feature_repo,
    get_store_repo,
    require_active_user,
    require_permission,
)

router = APIRouter(prefix="/stock-transfers", tags=["stock-transfers"])

FEATURE = "transfers"
FEATURE_OFF = "Las transferencias vienen con Multi-sucursal. Escríbenos para activarlo."


# DTOs ----------------------------------------------------------------------------------


class LineDTO(BaseModel):
    product_id: UUID
    quantity: int = Field(ge=1, le=MAX_ITEM_QUANTITY)


class CreateTransferDTO(BaseModel):
    to_branch_id: UUID
    items: list[LineDTO] = Field(min_length=1, max_length=MAX_TRANSFER_ITEMS)
    note: str | None = Field(default=None, max_length=200)
    client_key: str | None = Field(default=None, min_length=8, max_length=64)


class UpdateTransferDTO(BaseModel):
    items: list[LineDTO] = Field(min_length=1, max_length=MAX_TRANSFER_ITEMS)
    note: str | None = Field(default=None, max_length=200)


class ReceivedLineDTO(BaseModel):
    product_id: UUID
    quantity_received: int = Field(ge=0, le=MAX_ITEM_QUANTITY)
    reason: Literal["missing", "damaged", "other"] | None = None


class ReceiveTransferDTO(BaseModel):
    # Vacío: llegó todo lo enviado.
    items: list[ReceivedLineDTO] = Field(default_factory=list, max_length=MAX_TRANSFER_ITEMS)


class ItemBatchDTO(BaseModel):
    expires_on: date
    quantity: int


class TransferItemDTO(BaseModel):
    product_id: UUID
    product_name: str
    sku: str | None = None
    unit: str | None = None
    quantity: int
    quantity_received: int | None = None
    difference_reason: str | None = None
    batches: list[ItemBatchDTO] = []


class PersonStepDTO(BaseModel):
    name: str | None = None
    at: datetime | None = None


class TransferDTO(BaseModel):
    id: UUID
    code: str
    number: int
    status: str
    from_branch_id: UUID
    from_branch_name: str
    to_branch_id: UUID
    to_branch_name: str
    note: str | None = None
    products: int
    units: int
    # Unidades que no llegaron (recibida con diferencia).
    missing: int = 0
    created_at: datetime
    created: PersonStepDTO
    sent: PersonStepDTO | None = None
    received: PersonStepDTO | None = None
    cancelled: PersonStepDTO | None = None
    # Solo en el detalle.
    items: list[TransferItemDTO] | None = None


class TransferListDTO(BaseModel):
    items: list[TransferDTO]
    total: int
    limit: int
    offset: int


class TransferSummaryDTO(BaseModel):
    incoming: int
    outgoing: int
    drafts: int
    # Fase 4b: si esta persona puede crear y enviar ahora (permiso y función activa).
    can_send: bool = False
    # Fase 4d: la sucursal de la petición está en solo lectura (sin Multi-sucursal, no es la Principal).
    branch_read_only: bool = False


class DestinationDTO(BaseModel):
    id: UUID
    name: str


class DestinationListDTO(BaseModel):
    items: list[DestinationDTO]


def _step(transfer: StockTransfer, user_id: UUID | None, at: datetime | None) -> PersonStepDTO | None:
    if at is None:
        return None
    return PersonStepDTO(name=transfer.people.get(user_id) if user_id else None, at=at)


def _dto(transfer: StockTransfer, *, detail: bool) -> TransferDTO:
    return TransferDTO(
        id=transfer.id,
        code=transfer.code,
        number=transfer.number,
        status=transfer.status.value,
        from_branch_id=transfer.from_branch_id,
        from_branch_name=transfer.from_branch_name,
        to_branch_id=transfer.to_branch_id,
        to_branch_name=transfer.to_branch_name,
        note=transfer.note,
        products=transfer.products,
        units=transfer.units,
        missing=transfer.missing,
        created_at=transfer.created_at,
        created=PersonStepDTO(
            name=transfer.people.get(transfer.created_by_user_id) if transfer.created_by_user_id else None,
            at=transfer.created_at,
        ),
        sent=_step(transfer, transfer.sent_by_user_id, transfer.sent_at),
        received=_step(transfer, transfer.received_by_user_id, transfer.received_at),
        cancelled=_step(transfer, transfer.cancelled_by_user_id, transfer.cancelled_at),
        items=[
            TransferItemDTO(
                product_id=item.product_id,
                product_name=item.product_name,
                sku=item.sku,
                unit=item.unit,
                quantity=item.quantity,
                quantity_received=item.quantity_received,
                difference_reason=item.difference_reason,
                batches=[ItemBatchDTO(expires_on=b.expires_on, quantity=b.quantity) for b in item.batches],
            )
            for item in transfer.items
        ]
        if detail
        else None,
    )


# Dependencias --------------------------------------------------------------------------


def _actor(user: CurrentUserContext) -> Actor:
    return Actor(user_id=UUID(str(user.id)), branch_id=user.branch_id, branch_ids=user.branch_ids)


def _use_case(
    repo: StockTransferRepository = Depends(get_stock_transfer_repo),
    branches: BranchRepository = Depends(get_branch_repo),
    products: ProductRepository = Depends(get_product_repo),
) -> ManageTransfersUseCase:
    return ManageTransfersUseCase(repo, branches, products)


async def _can_receive(user: CurrentUserContext, stores: StoreRepository) -> bool:
    if user.can(StorePermission.TRANSFERS_RECEIVE):
        return True
    if user.role != "cashier":
        return False
    store = await stores.get_by_id(UUID(str(user.store_id)))
    return store is not None and can_with_grants(user.role, StorePermission.TRANSFERS_RECEIVE, store.cashier_permissions)


async def require_transfer_receive(
    user: CurrentUserContext = Depends(require_active_user),
    stores: StoreRepository = Depends(get_store_repo),
) -> CurrentUserContext:
    if not await _can_receive(user, stores):
        raise ForbiddenError("Permiso requerido: owner")
    return user


require_transfer_receive.permission = StorePermission.TRANSFERS_RECEIVE  # type: ignore[attr-defined]


async def require_transfer_reader(
    user: CurrentUserContext = Depends(require_active_user),
    stores: StoreRepository = Depends(get_store_repo),
) -> CurrentUserContext:
    if user.can(StorePermission.TRANSFERS_SEND) or await _can_receive(user, stores):
        return user
    raise ForbiddenError("Permiso requerido: owner")


async def require_transfers_feature(
    user: CurrentUserContext = Depends(require_permission(StorePermission.TRANSFERS_SEND)),
    stores: StoreRepository = Depends(get_store_repo),
    plans: PlanRepository = Depends(get_plan_repo),
    features: StoreFeatureRepository = Depends(get_store_feature_repo),
) -> CurrentUserContext:
    if not await included_feature_active(stores, plans, features, UUID(str(user.store_id)), FEATURE):
        raise ForbiddenError(FEATURE_OFF)
    return user


def _branch(user: CurrentUserContext) -> UUID:
    if user.branch_id is None:
        raise ConflictError(NO_BRANCH)
    return user.branch_id


# Rutas ---------------------------------------------------------------------------------


@router.get("", response_model=TransferListDTO)
async def list_transfers(
    box: Literal["incoming", "outgoing", "all"] = Query(default="all"),
    status: Literal["draft", "sent", "received", "cancelled"] | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0, le=100_000),
    user: CurrentUserContext = Depends(require_transfer_reader),
    repo: StockTransferRepository = Depends(get_stock_transfer_repo),
):
    items, total = await repo.list_page(
        UUID(str(user.store_id)), _branch(user), box=box, status=status, limit=limit, offset=offset
    )
    return TransferListDTO(items=[_dto(t, detail=False) for t in items], total=total, limit=limit, offset=offset)


@router.get("/summary", response_model=TransferSummaryDTO)
async def transfer_summary(
    user: CurrentUserContext = Depends(require_transfer_reader),
    repo: StockTransferRepository = Depends(get_stock_transfer_repo),
    stores: StoreRepository = Depends(get_store_repo),
    plans: PlanRepository = Depends(get_plan_repo),
    features: StoreFeatureRepository = Depends(get_store_feature_repo),
):
    store_id = UUID(str(user.store_id))
    summary = await repo.summary(store_id, _branch(user))
    active = await included_feature_active(stores, plans, features, store_id, FEATURE)
    return TransferSummaryDTO(
        incoming=summary.incoming,
        outgoing=summary.outgoing,
        drafts=summary.drafts,
        can_send=user.can(StorePermission.TRANSFERS_SEND) and active,
        # La misma regla que bloquea las escrituras (branch_guard): solo Multi-sucursal.
        branch_read_only=await branch_read_only(user, stores, plans, features),
    )


@router.get("/destinations", response_model=DestinationListDTO)
async def transfer_destinations(
    user: CurrentUserContext = Depends(require_transfers_feature),
    branches: BranchRepository = Depends(get_branch_repo),
):
    """Sucursales activas a las que se puede enviar desde la sucursal de la petición. Todas
    las del negocio: el Encargado de Centro envía a la Principal aunque no trabaje ahí."""
    origin = _branch(user)
    items = await branches.list_by_store(UUID(str(user.store_id)))
    return DestinationListDTO(
        items=[DestinationDTO(id=b.id, name=b.name) for b in items if b.is_active and b.id != origin]
    )


@router.get("/{transfer_id}", response_model=TransferDTO)
async def get_transfer(
    transfer_id: UUID,
    user: CurrentUserContext = Depends(require_transfer_reader),
    use_case: ManageTransfersUseCase = Depends(_use_case),
):
    return _dto(await use_case.get(UUID(str(user.store_id)), _actor(user), transfer_id), detail=True)


@router.post("", response_model=TransferDTO, status_code=201)
async def create_transfer(
    dto: CreateTransferDTO,
    user: CurrentUserContext = Depends(require_transfers_feature),
    use_case: ManageTransfersUseCase = Depends(_use_case),
):
    transfer = await use_case.create(
        UUID(str(user.store_id)),
        _actor(user),
        to_branch_id=dto.to_branch_id,
        lines=[Line(line.product_id, line.quantity) for line in dto.items],
        note=dto.note,
        client_key=dto.client_key,
    )
    return _dto(transfer, detail=True)


@router.put("/{transfer_id}", response_model=TransferDTO)
async def update_transfer(
    transfer_id: UUID,
    dto: UpdateTransferDTO,
    user: CurrentUserContext = Depends(require_transfers_feature),
    use_case: ManageTransfersUseCase = Depends(_use_case),
):
    transfer = await use_case.update(
        UUID(str(user.store_id)),
        _actor(user),
        transfer_id,
        lines=[Line(line.product_id, line.quantity) for line in dto.items],
        note=dto.note,
    )
    return _dto(transfer, detail=True)


@router.post("/{transfer_id}/send", response_model=TransferDTO)
async def send_transfer(
    transfer_id: UUID,
    user: CurrentUserContext = Depends(require_transfers_feature),
    use_case: ManageTransfersUseCase = Depends(_use_case),
):
    return _dto(await use_case.send(UUID(str(user.store_id)), _actor(user), transfer_id), detail=True)


@router.post("/{transfer_id}/receive", response_model=TransferDTO)
async def receive_transfer(
    transfer_id: UUID,
    dto: ReceiveTransferDTO | None = None,
    user: CurrentUserContext = Depends(require_transfer_receive),
    use_case: ManageTransfersUseCase = Depends(_use_case),
):
    lines = [ReceivedLine(line.product_id, line.quantity_received, line.reason) for line in (dto.items if dto else [])]
    return _dto(await use_case.receive(UUID(str(user.store_id)), _actor(user), transfer_id, lines), detail=True)


@router.post("/{transfer_id}/cancel", response_model=TransferDTO)
async def cancel_transfer(
    transfer_id: UUID,
    user: CurrentUserContext = Depends(require_permission(StorePermission.TRANSFERS_SEND)),
    use_case: ManageTransfersUseCase = Depends(_use_case),
):
    return _dto(await use_case.cancel(UUID(str(user.store_id)), _actor(user), transfer_id), detail=True)
