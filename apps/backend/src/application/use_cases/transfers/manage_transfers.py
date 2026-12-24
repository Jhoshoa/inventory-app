"""Transferencias de stock entre sucursales (plan de sucursales §6.6 y §14.11, Fase 4a).

Borrador → enviada (en camino) → recibida, o cancelada. Cada paso es una transacción (la
del endpoint) y empieza bloqueando la transferencia: dos toques a la vez se hacen uno
después del otro y el segundo ve el estado nuevo. Repetir un paso ya hecho devuelve la
transferencia tal cual (idempotente); un paso imposible es 409.

El stock se mueve con el mismo `update_stock` de las ventas (nunca queda negativo, los
lotes salen por FEFO), siempre en orden de `product_id`.

Quién (la ruta ya pidió el permiso): enviar, editar y cancelar, en la sucursal origen;
recibir, en la destino. El dueño, en todas (`branch_ids` None).
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID, uuid4

from src.application.exceptions import ApplicationError, ConflictError, ForbiddenError, NotFoundError
from src.domain.entities.stock_transfer import (
    MAX_ITEM_QUANTITY,
    MAX_TRANSFER_ITEMS,
    DifferenceReason,
    StockTransfer,
    TransferItem,
    TransferStatus,
    allocate_loss,
)
from src.domain.repositories.branch_repository import IBranchRepository
from src.domain.repositories.product_repository import IProductRepository
from src.domain.repositories.stock_transfer_repository import IStockTransferRepository

NOTE_MAX = 200
NOT_YOUR_BRANCH = "No trabajas en esa sucursal."
NO_BRANCH = "Elige en qué sucursal estás antes de transferir."


@dataclass(frozen=True)
class Line:
    product_id: UUID
    quantity: int


@dataclass(frozen=True)
class ReceivedLine:
    product_id: UUID
    quantity_received: int
    reason: str | None = None


@dataclass(frozen=True)
class Actor:
    user_id: UUID
    branch_id: UUID | None
    # None = todas (el dueño).
    branch_ids: frozenset[UUID] | None


def _works_in(actor: Actor, branch_id: UUID) -> bool:
    return actor.branch_ids is None or branch_id in actor.branch_ids


def _note(value: str | None) -> str | None:
    text = (value or "").strip()
    if len(text) > NOTE_MAX:
        raise ApplicationError(f"La nota puede tener hasta {NOTE_MAX} caracteres", {"field": "note"})
    return text or None


def _lines(lines: Iterable[Line]) -> list[Line]:
    items = list(lines)
    if not items:
        raise ApplicationError("Agrega al menos un producto", {"field": "items"})
    if len(items) > MAX_TRANSFER_ITEMS:
        raise ApplicationError(
            f"Una transferencia puede llevar hasta {MAX_TRANSFER_ITEMS} productos. Divídela en dos.",
            {"field": "items"},
        )
    seen: set[UUID] = set()
    for line in items:
        if line.product_id in seen:
            raise ApplicationError("Un producto aparece dos veces. Junta las cantidades.", {"field": "items"})
        seen.add(line.product_id)
        if not 1 <= line.quantity <= MAX_ITEM_QUANTITY:
            raise ApplicationError(
                f"La cantidad va de 1 a {MAX_ITEM_QUANTITY:,}".replace(",", "."), {"field": "items"}
            )
    return items


class ManageTransfersUseCase:
    def __init__(
        self,
        repo: IStockTransferRepository,
        branch_repo: IBranchRepository,
        product_repo: IProductRepository,
    ):
        self._repo = repo
        self._branches = branch_repo
        self._products = product_repo

    # Lectura -------------------------------------------------------------------------

    async def get(self, store_id: UUID, actor: Actor, transfer_id: UUID) -> StockTransfer:
        transfer = await self._repo.get(store_id, transfer_id)
        if transfer is None or not self._can_see(actor, transfer):
            raise NotFoundError("Transferencia no encontrada")
        return transfer

    def _can_see(self, actor: Actor, transfer: StockTransfer) -> bool:
        if _works_in(actor, transfer.from_branch_id):
            return True
        # La destino no ve los borradores de otra sucursal.
        return transfer.status != TransferStatus.DRAFT and _works_in(actor, transfer.to_branch_id)

    # Borrador ------------------------------------------------------------------------

    async def create(
        self,
        store_id: UUID,
        actor: Actor,
        *,
        to_branch_id: UUID,
        lines: Iterable[Line],
        note: str | None = None,
        client_key: str | None = None,
    ) -> StockTransfer:
        if client_key:
            existing = await self._repo.get_by_client_key(store_id, client_key)
            if existing is not None:
                # Doble toque o reintento: el mismo borrador (si es de quien lo pide).
                if not self._can_see(actor, existing):
                    raise ConflictError("Esa clave ya se usó.")
                return existing
        origin = actor.branch_id
        if origin is None:
            raise ConflictError(NO_BRANCH)
        items = _lines(lines)
        text = _note(note)
        await self._check_destination(store_id, origin, to_branch_id)
        await self._check_products(store_id, items)
        now = datetime.now(UTC)
        transfer = StockTransfer(
            id=uuid4(),
            store_id=store_id,
            number=await self._repo.next_number(store_id),
            from_branch_id=origin,
            to_branch_id=to_branch_id,
            status=TransferStatus.DRAFT,
            items=[TransferItem(product_id=line.product_id, quantity=line.quantity) for line in items],
            created_at=now,
            note=text,
            created_by_user_id=actor.user_id,
        )
        await self._repo.add(transfer, client_key or None)
        return await self._reload(store_id, transfer.id)

    async def update(
        self, store_id: UUID, actor: Actor, transfer_id: UUID, *, lines: Iterable[Line], note: str | None
    ) -> StockTransfer:
        transfer = await self._locked(store_id, actor, transfer_id)
        self._require_origin(actor, transfer)
        if transfer.status != TransferStatus.DRAFT:
            raise ConflictError("Solo se edita un borrador. Una transferencia enviada no cambia.")
        items = _lines(lines)
        text = _note(note)
        await self._check_products(store_id, items)
        await self._repo.replace_items(
            store_id, transfer.id, [TransferItem(product_id=line.product_id, quantity=line.quantity) for line in items], text
        )
        return await self._reload(store_id, transfer.id)

    # Enviar --------------------------------------------------------------------------

    async def send(self, store_id: UUID, actor: Actor, transfer_id: UUID) -> StockTransfer:
        transfer = await self._locked(store_id, actor, transfer_id)
        self._require_origin(actor, transfer)
        if transfer.status in (TransferStatus.SENT, TransferStatus.RECEIVED):
            return transfer
        if transfer.status == TransferStatus.CANCELLED:
            raise ConflictError("Esta transferencia está cancelada.")
        await self._check_destination(store_id, transfer.from_branch_id, transfer.to_branch_id)
        await self._check_products(store_id, [Line(item.product_id, item.quantity) for item in transfer.items])
        reason = f"{transfer.code} a {transfer.to_branch_name}"
        for item in sorted(transfer.items, key=lambda i: str(i.product_id)):
            batches = await self._products.move_out(
                store_id, item.product_id, item.quantity, branch_id=transfer.from_branch_id, reason=reason
            )
            await self._repo.save_sent_batches(store_id, transfer.id, item.product_id, batches)
        await self._repo.mark(store_id, transfer.id, TransferStatus.SENT.value, actor.user_id, datetime.now(UTC))
        return await self._reload(store_id, transfer.id)

    # Recibir -------------------------------------------------------------------------

    async def receive(
        self, store_id: UUID, actor: Actor, transfer_id: UUID, lines: Iterable[ReceivedLine] | None = None
    ) -> StockTransfer:
        transfer = await self._locked(store_id, actor, transfer_id)
        if not _works_in(actor, transfer.to_branch_id):
            raise ForbiddenError("Solo se recibe en la sucursal destino.")
        if transfer.status == TransferStatus.RECEIVED:
            return transfer
        if transfer.status != TransferStatus.SENT:
            raise ConflictError(
                "Esta transferencia está cancelada."
                if transfer.status == TransferStatus.CANCELLED
                else "Esta transferencia todavía no se envió."
            )
        received = self._received(transfer, lines)
        reason = f"{transfer.code} de {transfer.from_branch_name}"
        for item in sorted(transfer.items, key=lambda i: str(i.product_id)):
            quantity, why = received[item.product_id]
            arriving = allocate_loss(item, item.quantity - quantity)
            await self._products.move_in(
                store_id,
                item.product_id,
                quantity,
                branch_id=transfer.to_branch_id,
                reason=reason,
                batches=[(batch, arriving[batch.source_batch_id]) for batch in item.batches],
            )
            await self._repo.save_received(store_id, transfer.id, item.product_id, quantity, why)
        await self._repo.mark(store_id, transfer.id, TransferStatus.RECEIVED.value, actor.user_id, datetime.now(UTC))
        return await self._reload(store_id, transfer.id)

    def _received(self, transfer: StockTransfer, lines: Iterable[ReceivedLine] | None) -> dict[UUID, tuple[int, str | None]]:
        """Lo que llegó de cada producto (lo no dicho llegó completo)."""
        by_product = {item.product_id: item for item in transfer.items}
        result: dict[UUID, tuple[int, str | None]] = {item.product_id: (item.quantity, None) for item in transfer.items}
        valid_reasons = {reason.value for reason in DifferenceReason}
        for line in lines or ():
            item = by_product.get(line.product_id)
            if item is None:
                raise ApplicationError("Ese producto no está en la transferencia", {"field": "items"})
            if not 0 <= line.quantity_received <= item.quantity:
                raise ApplicationError(
                    f"De {item.product_name} llegan entre 0 y {item.quantity}", {"field": "items"}
                )
            reason = None
            if line.quantity_received < item.quantity:
                if line.reason not in valid_reasons:
                    raise ApplicationError(
                        f"Di por qué llegó menos de {item.product_name} (faltante, dañado u otro)",
                        {"field": "items"},
                    )
                reason = line.reason
            result[line.product_id] = (line.quantity_received, reason)
        return result

    # Cancelar ------------------------------------------------------------------------

    async def cancel(self, store_id: UUID, actor: Actor, transfer_id: UUID) -> StockTransfer:
        transfer = await self._locked(store_id, actor, transfer_id)
        self._require_origin(actor, transfer)
        if transfer.status == TransferStatus.CANCELLED:
            return transfer
        if transfer.status == TransferStatus.RECEIVED:
            raise ConflictError("Esta transferencia ya se recibió: no se puede cancelar.")
        if transfer.status == TransferStatus.SENT:
            reason = f"{transfer.code} cancelada"
            for item in sorted(transfer.items, key=lambda i: str(i.product_id)):
                await self._products.move_back(
                    store_id,
                    item.product_id,
                    item.quantity,
                    branch_id=transfer.from_branch_id,
                    reason=reason,
                    batches=item.batches,
                )
        await self._repo.mark(store_id, transfer.id, TransferStatus.CANCELLED.value, actor.user_id, datetime.now(UTC))
        return await self._reload(store_id, transfer.id)

    # Apoyo ---------------------------------------------------------------------------

    async def _locked(self, store_id: UUID, actor: Actor, transfer_id: UUID) -> StockTransfer:
        transfer = await self._repo.get(store_id, transfer_id, for_update=True)
        if transfer is None or not self._can_see(actor, transfer):
            raise NotFoundError("Transferencia no encontrada")
        return transfer

    def _require_origin(self, actor: Actor, transfer: StockTransfer) -> None:
        if not _works_in(actor, transfer.from_branch_id):
            raise ForbiddenError("Esto se hace en la sucursal que envía.")

    async def _reload(self, store_id: UUID, transfer_id: UUID) -> StockTransfer:
        transfer = await self._repo.get(store_id, transfer_id)
        assert transfer is not None
        return transfer

    async def _check_destination(self, store_id: UUID, origin_id: UUID, destination_id: UUID) -> None:
        if destination_id == origin_id:
            raise ApplicationError("Elige otra sucursal: no se transfiere a la misma.", {"field": "to_branch_id"})
        origin = await self._branches.get(store_id, origin_id)
        destination = await self._branches.get(store_id, destination_id)
        if destination is None:
            raise NotFoundError("Sucursal no encontrada")
        if origin is None or not origin.is_active:
            raise ConflictError("La sucursal que envía está desactivada.")
        if not destination.is_active:
            raise ConflictError(f"{destination.name} está desactivada. Actívala para enviarle stock.")

    async def _check_products(self, store_id: UUID, lines: list[Line]) -> None:
        ids = [line.product_id for line in lines]
        found = {product.id for product in await self._products.get_by_ids(store_id, ids)}
        missing = [product_id for product_id in ids if product_id not in found]
        if missing:
            raise ConflictError(
                "Un producto ya no existe. Quítalo de la transferencia.",
                {"code": "product_missing", "product_ids": [str(product_id) for product_id in missing]},
            )
