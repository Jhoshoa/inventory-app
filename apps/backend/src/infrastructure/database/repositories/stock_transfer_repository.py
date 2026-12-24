"""Transferencias entre sucursales (Fase 4a). Solo guarda y lee el documento; el stock se
mueve en el caso de uso con `ProductRepository.update_stock` (el mismo camino que una
venta)."""

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from src.domain.entities.stock_transfer import (
    StockTransfer,
    TransferItem,
    TransferItemBatch,
    TransferStatus,
    TransferSummary,
)
from src.domain.repositories.stock_transfer_repository import IStockTransferRepository
from src.infrastructure.database.models.branch_model import BranchModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.stock_transfer_model import (
    StockTransferItemBatchModel,
    StockTransferItemModel,
    StockTransferModel,
)
from src.infrastructure.database.models.store_model import StoreModel
from src.infrastructure.database.models.user_model import UserModel

INCOMING = "incoming"
OUTGOING = "outgoing"
BOXES = (INCOMING, OUTGOING, "all")


class StockTransferRepository(IStockTransferRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def next_number(self, store_id: UUID) -> int:
        # Bloquea la fila del negocio: dos borradores a la vez no toman el mismo número
        # (el único (store_id, number) lo garantiza igual).
        await self._session.execute(select(StoreModel.id).where(StoreModel.id == store_id).with_for_update())
        current = await self._session.scalar(
            select(func.max(StockTransferModel.number)).where(StockTransferModel.store_id == store_id)
        )
        return int(current or 0) + 1

    async def get(self, store_id: UUID, transfer_id: UUID, *, for_update: bool = False) -> StockTransfer | None:
        query = select(StockTransferModel).where(
            StockTransferModel.store_id == store_id, StockTransferModel.id == transfer_id
        )
        if for_update:
            # Un paso a la vez por transferencia: el segundo espera y ve el estado nuevo.
            query = query.with_for_update()
        model = await self._session.scalar(query)
        if model is None:
            return None
        if for_update:
            await self._session.refresh(model)
        return (await self._entities([model], with_items=True))[0]

    async def get_by_client_key(self, store_id: UUID, client_key: str) -> StockTransfer | None:
        model = await self._session.scalar(
            select(StockTransferModel).where(
                StockTransferModel.store_id == store_id, StockTransferModel.client_key == client_key
            )
        )
        return (await self._entities([model], with_items=True))[0] if model else None

    async def add(self, transfer: StockTransfer, client_key: str | None) -> None:
        self._session.add(
            StockTransferModel(
                id=transfer.id,
                store_id=transfer.store_id,
                number=transfer.number,
                from_branch_id=transfer.from_branch_id,
                to_branch_id=transfer.to_branch_id,
                status=transfer.status.value,
                note=transfer.note,
                client_key=client_key,
                created_by_user_id=transfer.created_by_user_id,
                created_at=transfer.created_at,
                updated_at=transfer.created_at,
            )
        )
        await self._session.flush()
        self._add_items(transfer.store_id, transfer.id, transfer.items)
        await self._session.flush()

    def _add_items(self, store_id: UUID, transfer_id: UUID, items: list[TransferItem]) -> None:
        for item in items:
            self._session.add(
                StockTransferItemModel(
                    id=uuid4(),
                    transfer_id=transfer_id,
                    store_id=store_id,
                    product_id=item.product_id,
                    quantity=item.quantity,
                )
            )

    async def replace_items(self, store_id: UUID, transfer_id: UUID, items: list[TransferItem], note: str | None) -> None:
        await self._session.execute(
            delete(StockTransferItemModel).where(
                StockTransferItemModel.store_id == store_id, StockTransferItemModel.transfer_id == transfer_id
            )
        )
        await self._session.execute(
            update(StockTransferModel)
            .where(StockTransferModel.store_id == store_id, StockTransferModel.id == transfer_id)
            .values(note=note, updated_at=func.now())
        )
        self._add_items(store_id, transfer_id, items)
        await self._session.flush()

    async def mark(self, store_id: UUID, transfer_id: UUID, status: str, user_id: UUID | None, at: datetime) -> None:
        fields = {
            TransferStatus.SENT.value: ("sent_by_user_id", "sent_at"),
            TransferStatus.RECEIVED.value: ("received_by_user_id", "received_at"),
            TransferStatus.CANCELLED.value: ("cancelled_by_user_id", "cancelled_at"),
        }[status]
        await self._session.execute(
            update(StockTransferModel)
            .where(StockTransferModel.store_id == store_id, StockTransferModel.id == transfer_id)
            .values({"status": status, fields[0]: user_id, fields[1]: at, "updated_at": at})
            .execution_options(synchronize_session=False)
        )
        await self._session.flush()

    async def _item_id(self, store_id: UUID, transfer_id: UUID, product_id: UUID) -> UUID:
        item_id = await self._session.scalar(
            select(StockTransferItemModel.id).where(
                StockTransferItemModel.store_id == store_id,
                StockTransferItemModel.transfer_id == transfer_id,
                StockTransferItemModel.product_id == product_id,
            )
        )
        if item_id is None:
            raise ValueError("Producto fuera de la transferencia")
        return item_id

    async def save_sent_batches(
        self, store_id: UUID, transfer_id: UUID, product_id: UUID, batches: list[TransferItemBatch]
    ) -> None:
        item_id = await self._item_id(store_id, transfer_id, product_id)
        for batch in batches:
            self._session.add(
                StockTransferItemBatchModel(
                    id=uuid4(),
                    item_id=item_id,
                    store_id=store_id,
                    source_batch_id=batch.source_batch_id,
                    expires_on=batch.expires_on,
                    alert_days=batch.alert_days,
                    quantity=batch.quantity,
                )
            )
        await self._session.flush()

    async def save_received(
        self, store_id: UUID, transfer_id: UUID, product_id: UUID, quantity_received: int, reason: str | None
    ) -> None:
        item_id = await self._item_id(store_id, transfer_id, product_id)
        await self._session.execute(
            update(StockTransferItemModel)
            .where(StockTransferItemModel.id == item_id)
            .values(quantity_received=quantity_received, difference_reason=reason)
            .execution_options(synchronize_session=False)
        )

    def _box_filter(self, branch_id: UUID, box: str):
        if box == INCOMING:
            # Lo que llega: los borradores de otra sucursal todavía no le incumben.
            return and_(
                StockTransferModel.to_branch_id == branch_id,
                StockTransferModel.status != TransferStatus.DRAFT.value,
            )
        if box == OUTGOING:
            return StockTransferModel.from_branch_id == branch_id
        return or_(
            StockTransferModel.from_branch_id == branch_id,
            and_(
                StockTransferModel.to_branch_id == branch_id,
                StockTransferModel.status != TransferStatus.DRAFT.value,
            ),
        )

    async def list_page(
        self,
        store_id: UUID,
        branch_id: UUID,
        *,
        box: str,
        status: str | None,
        limit: int,
        offset: int,
    ) -> tuple[list[StockTransfer], int]:
        filters = [StockTransferModel.store_id == store_id, self._box_filter(branch_id, box)]
        if status:
            filters.append(StockTransferModel.status == status)
        total = int(await self._session.scalar(select(func.count(StockTransferModel.id)).where(*filters)) or 0)
        models = list(
            (
                await self._session.scalars(
                    select(StockTransferModel)
                    .where(*filters)
                    .order_by(StockTransferModel.created_at.desc(), StockTransferModel.number.desc())
                    .limit(limit)
                    .offset(offset)
                )
            ).all()
        )
        return await self._entities(models, with_items=False), total

    async def summary(self, store_id: UUID, branch_id: UUID) -> TransferSummary:
        sent = TransferStatus.SENT.value
        draft = TransferStatus.DRAFT.value
        rows = (
            await self._session.execute(
                select(
                    func.count().filter(and_(StockTransferModel.to_branch_id == branch_id, StockTransferModel.status == sent)),
                    func.count().filter(and_(StockTransferModel.from_branch_id == branch_id, StockTransferModel.status == sent)),
                    func.count().filter(and_(StockTransferModel.from_branch_id == branch_id, StockTransferModel.status == draft)),
                ).where(
                    StockTransferModel.store_id == store_id,
                    StockTransferModel.status.in_((sent, draft)),
                    or_(StockTransferModel.to_branch_id == branch_id, StockTransferModel.from_branch_id == branch_id),
                )
            )
        ).one()
        return TransferSummary(incoming=int(rows[0] or 0), outgoing=int(rows[1] or 0), drafts=int(rows[2] or 0))

    async def open_for_branch(self, store_id: UUID, branch_id: UUID) -> int:
        return int(
            await self._session.scalar(
                select(func.count(StockTransferModel.id)).where(
                    StockTransferModel.store_id == store_id,
                    or_(
                        and_(
                            StockTransferModel.from_branch_id == branch_id,
                            StockTransferModel.status.in_((TransferStatus.DRAFT.value, TransferStatus.SENT.value)),
                        ),
                        and_(
                            StockTransferModel.to_branch_id == branch_id,
                            StockTransferModel.status == TransferStatus.SENT.value,
                        ),
                    ),
                )
            )
            or 0
        )

    async def in_transit_by_branch(self, store_id: UUID, product_id: UUID) -> dict[UUID, int]:
        """Unidades de un producto en camino a cada sucursal (Fase 4b: "Stock por sucursal")."""
        rows = await self._session.execute(
            select(StockTransferModel.to_branch_id, func.sum(StockTransferItemModel.quantity))
            .join(StockTransferModel, StockTransferModel.id == StockTransferItemModel.transfer_id)
            .where(
                StockTransferItemModel.store_id == store_id,
                StockTransferItemModel.product_id == product_id,
                StockTransferModel.status == TransferStatus.SENT.value,
            )
            .group_by(StockTransferModel.to_branch_id)
        )
        return {branch_id: int(units or 0) for branch_id, units in rows.all()}

    async def product_in_transit(self, store_id: UUID, product_id: UUID) -> bool:
        found = await self._session.scalar(
            select(StockTransferItemModel.id)
            .join(StockTransferModel, StockTransferModel.id == StockTransferItemModel.transfer_id)
            .where(
                StockTransferItemModel.store_id == store_id,
                StockTransferItemModel.product_id == product_id,
                StockTransferModel.status == TransferStatus.SENT.value,
            )
            .limit(1)
        )
        return found is not None

    async def _entities(self, models: list[StockTransferModel], *, with_items: bool) -> list[StockTransfer]:
        if not models:
            return []
        store_id = models[0].store_id
        branch_names = dict(
            (
                await self._session.execute(select(BranchModel.id, BranchModel.name).where(BranchModel.store_id == store_id))
            ).all()
        )
        people_ids = {
            person
            for model in models
            for person in (
                model.created_by_user_id,
                model.sent_by_user_id,
                model.received_by_user_id,
                model.cancelled_by_user_id,
            )
            if person is not None
        }
        people: dict[UUID, str] = {}
        if people_ids:
            people = {
                user_id: (full_name or email or "")
                for user_id, full_name, email in (
                    await self._session.execute(
                        select(UserModel.id, UserModel.full_name, UserModel.email).where(UserModel.id.in_(people_ids))
                    )
                ).all()
            }
        items_by_transfer: dict[UUID, list[TransferItem]] = {model.id: [] for model in models}
        totals: dict[UUID, tuple[int, int, int]] = {}
        if not with_items:
            totals = {
                transfer_id: (int(count), int(units or 0), int(missing or 0))
                for transfer_id, count, units, missing in (
                    await self._session.execute(
                        select(
                            StockTransferItemModel.transfer_id,
                            func.count(StockTransferItemModel.id),
                            func.sum(StockTransferItemModel.quantity),
                            func.sum(
                                StockTransferItemModel.quantity
                                - func.coalesce(StockTransferItemModel.quantity_received, StockTransferItemModel.quantity)
                            ),
                        )
                        .where(StockTransferItemModel.transfer_id.in_(list(items_by_transfer)))
                        .group_by(StockTransferItemModel.transfer_id)
                    )
                ).all()
            }
        if with_items:
            product = aliased(ProductModel)
            rows = (
                await self._session.execute(
                    select(StockTransferItemModel, product.name, product.sku, product.unit)
                    .join(product, product.id == StockTransferItemModel.product_id)
                    .where(StockTransferItemModel.transfer_id.in_(list(items_by_transfer)))
                    .order_by(product.name.asc(), StockTransferItemModel.product_id.asc())
                )
            ).all()
            item_ids = [item.id for item, *_ in rows]
            batches_by_item: dict[UUID, list[TransferItemBatch]] = {item_id: [] for item_id in item_ids}
            if item_ids:
                for batch in (
                    await self._session.scalars(
                        select(StockTransferItemBatchModel)
                        .where(StockTransferItemBatchModel.item_id.in_(item_ids))
                        .order_by(StockTransferItemBatchModel.expires_on.asc())
                    )
                ).all():
                    batches_by_item[batch.item_id].append(
                        TransferItemBatch(
                            source_batch_id=batch.source_batch_id,
                            expires_on=batch.expires_on,
                            alert_days=batch.alert_days,
                            quantity=batch.quantity,
                        )
                    )
            for item, name, sku, unit in rows:
                items_by_transfer[item.transfer_id].append(
                    TransferItem(
                        product_id=item.product_id,
                        quantity=item.quantity,
                        product_name=name,
                        sku=sku,
                        unit=unit,
                        quantity_received=item.quantity_received,
                        difference_reason=item.difference_reason,
                        batches=batches_by_item[item.id],
                    )
                )
        return [
            StockTransfer(
                id=model.id,
                store_id=model.store_id,
                number=model.number,
                from_branch_id=model.from_branch_id,
                to_branch_id=model.to_branch_id,
                status=TransferStatus(model.status),
                items=items_by_transfer[model.id],
                created_at=model.created_at,
                note=model.note,
                from_branch_name=branch_names.get(model.from_branch_id, ""),
                to_branch_name=branch_names.get(model.to_branch_id, ""),
                created_by_user_id=model.created_by_user_id,
                sent_by_user_id=model.sent_by_user_id,
                sent_at=model.sent_at,
                received_by_user_id=model.received_by_user_id,
                received_at=model.received_at,
                cancelled_by_user_id=model.cancelled_by_user_id,
                cancelled_at=model.cancelled_at,
                people={
                    person: people[person]
                    for person in (
                        model.created_by_user_id,
                        model.sent_by_user_id,
                        model.received_by_user_id,
                        model.cancelled_by_user_id,
                    )
                    if person in people
                },
                item_count=None if with_items else totals.get(model.id, (0, 0, 0))[0],
                unit_total=None if with_items else totals.get(model.id, (0, 0, 0))[1],
                missing_total=None if with_items else totals.get(model.id, (0, 0, 0))[2],
            )
            for model in models
        ]
