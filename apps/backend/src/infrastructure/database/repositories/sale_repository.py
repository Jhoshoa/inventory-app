from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from src.domain.entities.sale import Sale, SaleItem
from src.domain.repositories.sale_repository import ISaleRepository
from src.infrastructure.database.branch_defaults import branch_filter
from src.infrastructure.database.models.branch_model import BranchModel
from src.infrastructure.database.models.sale_model import SaleItemModel, SaleModel
from src.infrastructure.database.models.user_model import UserModel


class SaleRepository(ISaleRepository):
    """Ventas. Las listas, resúmenes, reportes y descargas son de la sucursal de la
    petición (Fase 3a). Una venta por su id se encuentra en todo el negocio (anularla
    devuelve el stock a **su** sucursal)."""

    def __init__(self, session: AsyncSession):
        self._session = session

    def _here(self, store_id: UUID) -> list:
        return branch_filter(self._session, store_id, SaleModel.branch_id)

    async def save(self, sale: Sale) -> Sale:
        model = SaleModel(
            id=sale.id,
            store_id=sale.store_id,
            device_id=sale.device_id,
            customer_name=sale.customer_name,
            subtotal=sale.subtotal,
            discount=sale.discount_amount,
            discount_type=sale.discount_type,
            discount_value=sale.discount_value,
            total=sale.total,
            items_count=len(sale.items),
            payment_method=sale.payment_method,
            status=sale.status,
            business_day_id=sale.business_day_id,
            business_date=sale.business_date,
            created_by_user_id=sale.created_by_user_id,
            created_at=sale.created_at,
        )
        for item in sale.items:
            item_model = SaleItemModel(
                id=item.id,
                sale_id=sale.id,
                product_id=item.product_id,
                product_name=item.product_name,
                quantity=item.quantity,
                unit_price=item.unit_price,
                subtotal=item.subtotal,
            )
            model.items.append(item_model)
        self._session.add(model)
        await self._session.flush()
        return sale

    async def get_by_id(self, store_id: UUID, sale_id: UUID) -> Sale | None:
        result = await self._session.execute(
            select(SaleModel)
            .where(SaleModel.store_id == store_id, SaleModel.id == sale_id, SaleModel.deleted_at.is_(None))
            .options(selectinload(SaleModel.items))
        )
        model = result.scalar_one_or_none()
        if not model:
            return None
        names = await self._user_names([model])
        return self._to_entity(model, names)

    async def list_by_store(
        self,
        store_id: UUID,
        *,
        start_at: datetime | None = None,
        end_at: datetime | None = None,
        status: str = "all",
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[Sale], int]:
        filters = [SaleModel.store_id == store_id, *self._here(store_id), SaleModel.deleted_at.is_(None)]
        if start_at is not None:
            filters.append(SaleModel.created_at >= start_at)
        if end_at is not None:
            filters.append(SaleModel.created_at < end_at)
        if status != "all":
            filters.append(SaleModel.status == status)

        total_result = await self._session.execute(select(func.count(SaleModel.id)).where(*filters))
        result = await self._session.execute(
            select(SaleModel)
            .where(*filters)
            .options(selectinload(SaleModel.items))
            .order_by(SaleModel.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
        models = list(result.scalars().all())
        names = await self._user_names(models)
        sales = [self._to_entity(model, names) for model in models]
        return sales, int(total_result.scalar_one() or 0)

    async def sales_summary_for_range(self, store_id: UUID, start: datetime, end: datetime) -> dict:
        result = await self._session.execute(
            select(
                func.coalesce(func.sum(SaleModel.total), 0),
                func.count(SaleModel.id),
                func.coalesce(func.sum(SaleModel.items_count), 0),
            ).where(
                SaleModel.store_id == store_id,
                *self._here(store_id),
                SaleModel.deleted_at.is_(None),
                SaleModel.created_at >= start,
                SaleModel.created_at < end,
                SaleModel.status == "completed",
            )
        )
        total, count, items_count = result.one()
        return {
            "total_sales": Decimal(str(total or 0)),
            "sales_count": int(count or 0),
            "items_count": int(items_count or 0),
        }

    async def sales_summary_for_business_date_range(self, store_id: UUID, from_date: date, to_date: date) -> dict:
        result = await self._session.execute(
            select(
                func.coalesce(func.sum(SaleModel.total), 0),
                func.count(SaleModel.id),
                func.coalesce(func.sum(SaleModel.items_count), 0),
            ).where(*self._business_date_filters(store_id, from_date, to_date), SaleModel.status == "completed")
        )
        total, count, items_count = result.one()
        return {
            "total_sales": Decimal(str(total or 0)),
            "sales_count": int(count or 0),
            "items_count": int(items_count or 0),
        }

    async def sales_summary_for_business_day(self, store_id: UUID, business_day_id: UUID) -> dict:
        result = await self._session.execute(
            select(
                func.coalesce(func.sum(SaleModel.total), 0),
                func.count(SaleModel.id),
                func.coalesce(func.sum(SaleModel.items_count), 0),
            ).where(
                SaleModel.store_id == store_id,
                *self._here(store_id),
                SaleModel.business_day_id == business_day_id,
                SaleModel.deleted_at.is_(None),
                SaleModel.status == "completed",
            )
        )
        total, count, items_count = result.one()
        voided_result = await self._session.execute(
            select(func.count(SaleModel.id)).where(
                SaleModel.store_id == store_id,
                *self._here(store_id),
                SaleModel.business_day_id == business_day_id,
                SaleModel.deleted_at.is_(None),
                SaleModel.status == "voided",
            )
        )
        return {
            "total_sales": Decimal(str(total or 0)),
            "sales_count": int(count or 0),
            "items_count": int(items_count or 0),
            "voided_sales_count": int(voided_result.scalar_one() or 0),
        }

    async def sales_closing_summary_for_business_day(self, store_id: UUID, business_day_id: UUID) -> dict:
        summary = await self.sales_summary_for_business_day(store_id, business_day_id)
        payment_result = await self._session.execute(
            select(
                SaleModel.payment_method,
                func.coalesce(func.sum(SaleModel.total), 0),
            ).where(
                SaleModel.store_id == store_id,
                *self._here(store_id),
                SaleModel.business_day_id == business_day_id,
                SaleModel.deleted_at.is_(None),
                SaleModel.status == "completed",
            ).group_by(SaleModel.payment_method)
        )
        totals = {
            "cash_sales_total": Decimal(0),
            "qr_sales_total": Decimal(0),
            "transfer_sales_total": Decimal(0),
            "card_sales_total": Decimal(0),
        }
        mapping = {
            "efectivo": "cash_sales_total",
            "qr": "qr_sales_total",
            "transferencia": "transfer_sales_total",
            "tarjeta": "card_sales_total",
        }
        for payment_method, total in payment_result.all():
            key = mapping.get(payment_method)
            if key:
                totals[key] = Decimal(str(total or 0))
        return {**summary, **totals}

    async def voids_by_person_for_business_days(
        self, store_id: UUID, business_day_ids: list[UUID]
    ) -> dict[UUID, list[dict]]:
        """Anuladas por persona en cada jornada (cierre y Reportes). Se calcula en vivo:
        el Cajero solo anula con el día abierto, así que después del cierre solo puede
        cambiar si el Dueño anula, y eso también tiene que verse."""
        if not business_day_ids:
            return {}
        rows = await self._session.execute(
            select(
                SaleModel.business_day_id,
                SaleModel.voided_by_user_id,
                UserModel.full_name,
                UserModel.email,
                func.count(SaleModel.id),
                func.coalesce(func.sum(SaleModel.total), 0),
            )
            .outerjoin(UserModel, UserModel.id == SaleModel.voided_by_user_id)
            .where(
                SaleModel.store_id == store_id,
                *self._here(store_id),
                SaleModel.business_day_id.in_(business_day_ids),
                SaleModel.deleted_at.is_(None),
                SaleModel.status == "voided",
            )
            .group_by(SaleModel.business_day_id, SaleModel.voided_by_user_id, UserModel.full_name, UserModel.email)
        )
        result: dict[UUID, list[dict]] = {}
        for day_id, user_id, full_name, email, count, total in rows.all():
            name = (full_name or "").strip() or (email.split("@", 1)[0] if email else None)
            result.setdefault(day_id, []).append(
                {"user_id": user_id, "name": name, "count": int(count), "total": Decimal(str(total or 0))}
            )
        for people in result.values():
            people.sort(key=lambda row: (-row["count"], -row["total"], row["name"] or ""))
        return result

    async def latest_sales(self, store_id: UUID, limit: int = 5) -> list[Sale]:
        result = await self._session.execute(
            select(SaleModel)
            .where(SaleModel.store_id == store_id, *self._here(store_id), SaleModel.deleted_at.is_(None))
            .options(selectinload(SaleModel.items))
            .order_by(SaleModel.created_at.desc())
            .limit(limit)
        )
        sales = []
        for model in result.scalars().all():
            sales.append(self._to_entity(model))
        return sales

    async def latest_sales_for_range(
        self,
        store_id: UUID,
        start: datetime,
        end: datetime,
        limit: int = 5,
    ) -> list[Sale]:
        result = await self._session.execute(
            select(SaleModel)
            .where(
                SaleModel.store_id == store_id,
                *self._here(store_id),
                SaleModel.deleted_at.is_(None),
                SaleModel.created_at >= start,
                SaleModel.created_at < end,
            )
            .options(selectinload(SaleModel.items))
            .order_by(SaleModel.created_at.desc())
            .limit(limit)
        )
        return [self._to_entity(model) for model in result.scalars().all()]

    async def mark_voided(
        self, store_id: UUID, sale_id: UUID, reason: str, voided_by_user_id: UUID | None = None
    ) -> Sale | None:
        result = await self._session.execute(
            select(SaleModel)
            .where(SaleModel.store_id == store_id, SaleModel.id == sale_id, SaleModel.deleted_at.is_(None))
            .options(selectinload(SaleModel.items))
        )
        model = result.scalar_one_or_none()
        if model is None:
            return None
        model.status = "voided"
        model.voided_at = datetime.now(UTC)
        model.void_reason = reason
        model.voided_by_user_id = voided_by_user_id
        model.version = (model.version or 0) + 1
        model.updated_at = datetime.now(UTC)
        await self._session.flush()
        return await self.get_by_id(store_id, sale_id)

    async def list_for_export(self, store_id: UUID, start: datetime, end: datetime) -> list[dict]:
        result = await self._session.execute(
            select(SaleModel)
            .where(
                SaleModel.store_id == store_id,
                *self._here(store_id),
                SaleModel.deleted_at.is_(None),
                SaleModel.created_at >= start,
                SaleModel.created_at < end,
            )
            .order_by(SaleModel.created_at.desc(), SaleModel.id.asc())
        )
        return [
            {
                "id": model.id,
                "created_at": model.created_at,
                "status": model.status,
                "payment_method": model.payment_method,
                "total": model.total,
                "items_count": model.items_count,
                "customer_name": model.customer_name,
                "device_id": model.device_id,
                "branch_id": model.branch_id,
            }
            for model in result.scalars().all()
        ]

    async def totals_by_branch(self, store_id: UUID, start: datetime, end: datetime) -> list[dict]:
        """Ventas completadas por sucursal (reporte consolidado, Fase 3d): todas las activas,
        también en 0, y las inactivas que vendieron en el rango. La Principal primero."""
        sold = await self._session.execute(
            select(SaleModel.branch_id, func.coalesce(func.sum(SaleModel.total), 0), func.count(SaleModel.id))
            .where(
                SaleModel.store_id == store_id,
                SaleModel.deleted_at.is_(None),
                SaleModel.created_at >= start,
                SaleModel.created_at < end,
                SaleModel.status == "completed",
            )
            .group_by(SaleModel.branch_id)
        )
        totals = {branch_id: (Decimal(str(total or 0)), int(count or 0)) for branch_id, total, count in sold.all()}
        branches = await self._session.execute(
            select(BranchModel.id, BranchModel.name, BranchModel.is_active)
            .where(BranchModel.store_id == store_id)
            .order_by(BranchModel.is_primary.desc(), BranchModel.name.asc())
        )
        return [
            {
                "branch_id": branch_id,
                "name": name,
                "total_sales": totals.get(branch_id, (Decimal("0"), 0))[0],
                "sales_count": totals.get(branch_id, (Decimal("0"), 0))[1],
            }
            for branch_id, name, is_active in branches.all()
            if is_active or branch_id in totals
        ]

    async def totals_by_payment_method(self, store_id: UUID, start: datetime, end: datetime) -> list[dict]:
        result = await self._session.execute(
            select(
                SaleModel.payment_method,
                func.coalesce(func.sum(SaleModel.total), 0).label("total"),
                func.count(SaleModel.id).label("count"),
            )
            .where(
                SaleModel.store_id == store_id,
                *self._here(store_id),
                SaleModel.deleted_at.is_(None),
                SaleModel.created_at >= start,
                SaleModel.created_at < end,
                SaleModel.status == "completed",
            )
            .group_by(SaleModel.payment_method)
            .order_by(func.coalesce(func.sum(SaleModel.total), 0).desc())
        )
        return [
            {"payment_method": payment_method, "total": Decimal(str(total or 0)), "count": int(count or 0)}
            for payment_method, total, count in result.all()
        ]

    async def totals_by_payment_method_for_business_date_range(
        self,
        store_id: UUID,
        from_date: date,
        to_date: date,
    ) -> list[dict]:
        result = await self._session.execute(
            select(
                SaleModel.payment_method,
                func.coalesce(func.sum(SaleModel.total), 0).label("total"),
                func.count(SaleModel.id).label("count"),
            )
            .where(*self._business_date_filters(store_id, from_date, to_date), SaleModel.status == "completed")
            .group_by(SaleModel.payment_method)
            .order_by(func.coalesce(func.sum(SaleModel.total), 0).desc())
        )
        return [
            {"payment_method": payment_method, "total": Decimal(str(total or 0)), "count": int(count or 0)}
            for payment_method, total, count in result.all()
        ]

    async def top_products(self, store_id: UUID, start: datetime, end: datetime, limit: int = 5) -> list[dict]:
        result = await self._session.execute(
            select(
                SaleItemModel.product_id,
                SaleItemModel.product_name,
                func.coalesce(func.sum(SaleItemModel.quantity), 0).label("quantity"),
                func.coalesce(func.sum(SaleItemModel.subtotal), 0).label("total"),
            )
            .join(SaleModel, SaleModel.id == SaleItemModel.sale_id)
            .where(
                SaleModel.store_id == store_id,
                *self._here(store_id),
                SaleModel.deleted_at.is_(None),
                SaleModel.created_at >= start,
                SaleModel.created_at < end,
                SaleModel.status == "completed",
            )
            .group_by(SaleItemModel.product_id, SaleItemModel.product_name)
            .order_by(func.coalesce(func.sum(SaleItemModel.quantity), 0).desc())
            .limit(limit)
        )
        return [
            {
                "product_id": product_id,
                "product_name": product_name,
                "quantity": int(quantity or 0),
                "total": Decimal(str(total or 0)),
            }
            for product_id, product_name, quantity, total in result.all()
        ]

    async def top_products_for_business_date_range(
        self,
        store_id: UUID,
        from_date: date,
        to_date: date,
        limit: int = 5,
    ) -> list[dict]:
        result = await self._session.execute(
            select(
                SaleItemModel.product_id,
                SaleItemModel.product_name,
                func.coalesce(func.sum(SaleItemModel.quantity), 0).label("quantity"),
                func.coalesce(func.sum(SaleItemModel.subtotal), 0).label("total"),
            )
            .join(SaleModel, SaleModel.id == SaleItemModel.sale_id)
            .where(*self._business_date_filters(store_id, from_date, to_date), SaleModel.status == "completed")
            .group_by(SaleItemModel.product_id, SaleItemModel.product_name)
            .order_by(func.coalesce(func.sum(SaleItemModel.quantity), 0).desc())
            .limit(limit)
        )
        return [
            {
                "product_id": product_id,
                "product_name": product_name,
                "quantity": int(quantity or 0),
                "total": Decimal(str(total or 0)),
            }
            for product_id, product_name, quantity, total in result.all()
        ]

    def _business_date_filters(self, store_id: UUID, from_date: date, to_date: date) -> list:
        return [
            SaleModel.store_id == store_id,
            *self._here(store_id),
            SaleModel.deleted_at.is_(None),
            SaleModel.business_date >= from_date,
            SaleModel.business_date <= to_date,
        ]

    async def _user_names(self, models: list[SaleModel]) -> dict[UUID, str]:
        """Nombre de quien vendio o anulo, en una sola consulta para toda la pagina."""
        user_ids = {
            user_id
            for model in models
            for user_id in (model.created_by_user_id, model.voided_by_user_id, model.synced_by_user_id)
            if user_id is not None
        }
        if not user_ids:
            return {}
        result = await self._session.execute(
            select(UserModel.id, UserModel.full_name, UserModel.email).where(UserModel.id.in_(user_ids))
        )
        return {
            user_id: (full_name or "").strip() or email.split("@", 1)[0]
            for user_id, full_name, email in result.all()
        }

    def _to_entity(self, model: SaleModel, names: dict[UUID, str] | None = None) -> Sale:
        items = [
            SaleItem(
                id=i.id,
                product_id=i.product_id,
                product_name=i.product_name,
                quantity=i.quantity,
                unit_price=i.unit_price,
                subtotal=i.subtotal,
            )
            for i in model.items
        ]
        return Sale(
            id=model.id,
            store_id=model.store_id,
            items=items,
            subtotal=model.subtotal,
            discount_type=model.discount_type,
            discount_value=model.discount_value or Decimal(0),
            discount_amount=model.discount or Decimal(0),
            total=model.total,
            payment_method=model.payment_method,
            status=model.status,
            business_day_id=model.business_day_id,
            business_date=model.business_date,
            created_by_user_id=model.created_by_user_id,
            device_id=model.device_id,
            customer_name=model.customer_name,
            created_at=model.created_at,
            voided_at=model.voided_at,
            void_reason=model.void_reason,
            voided_by_user_id=model.voided_by_user_id,
            created_by_name=(names or {}).get(model.created_by_user_id) if model.created_by_user_id else None,
            voided_by_name=(names or {}).get(model.voided_by_user_id) if model.voided_by_user_id else None,
            synced_by_user_id=model.synced_by_user_id,
            branch_id=model.branch_id,
            synced_by_name=(names or {}).get(model.synced_by_user_id) if model.synced_by_user_id else None,
        )
