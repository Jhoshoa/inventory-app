from datetime import UTC, date, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.branch import Branch, BranchToday
from src.domain.repositories.branch_repository import IBranchRepository
from src.infrastructure.database.models.branch_model import BranchModel
from src.infrastructure.database.models.membership_model import MembershipBranchModel, MembershipModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.product_stock_model import ProductStockModel
from src.infrastructure.database.models.sale_model import SaleModel
from src.infrastructure.database.models.store_business_day_model import StoreBusinessDayModel
from src.infrastructure.database.models.store_model import StoreModel
from src.infrastructure.database.stock_source import reads_branch_stock
from src.infrastructure.database.repositories.stock_transfer_repository import StockTransferRepository


class BranchRepository(IBranchRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def list_by_store(self, store_id: UUID) -> list[Branch]:
        rows = (
            await self._session.execute(
                select(BranchModel)
                .where(BranchModel.store_id == store_id)
                .order_by(BranchModel.is_primary.desc(), BranchModel.is_active.desc(), BranchModel.name.asc())
            )
        ).scalars().all()
        return [self._to_entity(row) for row in rows]

    async def get(self, store_id: UUID, branch_id: UUID) -> Branch | None:
        model = await self._session.get(BranchModel, branch_id)
        if model is None or model.store_id != store_id:
            return None
        return self._to_entity(model)

    async def lock_store(self, store_id: UUID) -> None:
        await self._session.execute(select(StoreModel.id).where(StoreModel.id == store_id).with_for_update())

    async def count_active(self, store_id: UUID) -> int:
        return int(
            await self._session.scalar(
                select(func.count(BranchModel.id)).where(
                    BranchModel.store_id == store_id, BranchModel.is_active.is_(True)
                )
            )
            or 0
        )

    async def name_taken(self, store_id: UUID, name: str, exclude_id: UUID | None = None) -> bool:
        query = select(BranchModel.id).where(
            BranchModel.store_id == store_id, func.lower(BranchModel.name) == name.lower()
        )
        if exclude_id is not None:
            query = query.where(BranchModel.id != exclude_id)
        return (await self._session.execute(query.limit(1))).first() is not None

    async def save(self, branch: Branch) -> Branch:
        model = await self._session.get(BranchModel, branch.id)
        if model is None:
            model = BranchModel(id=branch.id, store_id=branch.store_id, is_primary=branch.is_primary, kind=branch.kind)
            self._session.add(model)
        model.name = branch.name
        model.address = branch.address
        model.phone = branch.phone
        model.is_active = branch.is_active
        model.updated_at = datetime.now(UTC)
        await self._session.flush()
        return self._to_entity(model)

    async def product_stock(self, store_id: UUID, product_id: UUID) -> list[tuple[Branch, int, int]] | None:
        """Stock de un producto en cada sucursal activa (Fase 3d), la Principal primero; None
        si el producto no es del negocio. Sin fila, 0 y el mínimo del producto. La Principal
        sale de donde lee la app (`STOCK_READ_SOURCE`): `legacy` = `products.stock`."""
        product = (
            await self._session.execute(
                select(ProductModel.stock, ProductModel.min_stock).where(
                    ProductModel.id == product_id, ProductModel.store_id == store_id, ProductModel.deleted_at.is_(None)
                )
            )
        ).one_or_none()
        if product is None:
            return None
        rows = {
            branch_id: (quantity, min_stock)
            for branch_id, quantity, min_stock in (
                await self._session.execute(
                    select(ProductStockModel.branch_id, ProductStockModel.quantity, ProductStockModel.min_stock).where(
                        ProductStockModel.product_id == product_id
                    )
                )
            ).all()
        }
        result = []
        for branch in [b for b in await self.list_by_store(store_id) if b.is_active]:
            if branch.is_primary and not reads_branch_stock():
                quantity, min_stock = product.stock, product.min_stock
            else:
                quantity, min_stock = rows.get(branch.id, (0, None))
            result.append((branch, int(quantity or 0), int(min_stock if min_stock is not None else product.min_stock or 0)))
        return result

    async def open_transfers(self, store_id: UUID, branch_id: UUID) -> int:
        """Fase 4a: borradores que salen de la sucursal y enviadas que salen o llegan."""
        return await StockTransferRepository(self._session).open_for_branch(store_id, branch_id)

    async def stock_units(self, branch_id: UUID) -> int:
        return int(
            await self._session.scalar(
                select(func.coalesce(func.sum(ProductStockModel.quantity), 0)).where(
                    ProductStockModel.branch_id == branch_id
                )
            )
            or 0
        )

    async def has_open_day(self, branch_id: UUID) -> bool:
        return (
            await self._session.execute(
                select(StoreBusinessDayModel.id)
                .where(StoreBusinessDayModel.branch_id == branch_id, StoreBusinessDayModel.status == "open")
                .limit(1)
            )
        ).first() is not None

    async def people_only_here(self, store_id: UUID, branch_id: UUID) -> int:
        branches_per_member = (
            select(MembershipBranchModel.membership_id, func.count().label("n"))
            .join(BranchModel, BranchModel.id == MembershipBranchModel.branch_id)
            .where(MembershipBranchModel.store_id == store_id, BranchModel.is_active.is_(True))
            .group_by(MembershipBranchModel.membership_id)
            .subquery()
        )
        return int(
            await self._session.scalar(
                select(func.count(MembershipModel.id))
                .join(MembershipBranchModel, MembershipBranchModel.membership_id == MembershipModel.id)
                .join(branches_per_member, branches_per_member.c.membership_id == MembershipModel.id)
                .where(
                    MembershipModel.store_id == store_id,
                    MembershipModel.is_active.is_(True),
                    MembershipModel.role != "owner",
                    MembershipBranchModel.branch_id == branch_id,
                    branches_per_member.c.n == 1,
                )
            )
            or 0
        )

    async def today(self, store_id: UUID, business_date: date) -> dict[UUID, BranchToday]:
        result: dict[UUID, BranchToday] = {}
        days = await self._session.execute(
            select(StoreBusinessDayModel.branch_id).where(
                StoreBusinessDayModel.store_id == store_id, StoreBusinessDayModel.status == "open"
            )
        )
        for (branch_id,) in days.all():
            result.setdefault(branch_id, BranchToday()).day_open = True
        sales = await self._session.execute(
            select(SaleModel.branch_id, func.coalesce(func.sum(SaleModel.total), 0), func.count(SaleModel.id))
            .where(
                SaleModel.store_id == store_id,
                SaleModel.business_date == business_date,
                SaleModel.status == "completed",
                SaleModel.deleted_at.is_(None),
            )
            .group_by(SaleModel.branch_id)
        )
        for branch_id, total, count in sales.all():
            today = result.setdefault(branch_id, BranchToday())
            today.sales_total, today.sales_count = str(total), int(count)
        people = await self._session.execute(
            select(MembershipBranchModel.branch_id, func.count())
            .join(MembershipModel, MembershipModel.id == MembershipBranchModel.membership_id)
            .where(MembershipBranchModel.store_id == store_id, MembershipModel.is_active.is_(True))
            .group_by(MembershipBranchModel.branch_id)
        )
        for branch_id, count in people.all():
            result.setdefault(branch_id, BranchToday()).people = int(count)
        return result

    @staticmethod
    def _to_entity(model: BranchModel) -> Branch:
        return Branch(
            id=model.id,
            store_id=model.store_id,
            name=model.name,
            is_primary=bool(model.is_primary),
            is_active=bool(model.is_active),
            address=model.address,
            phone=model.phone,
            kind=model.kind,
            created_at=model.created_at,
        )
