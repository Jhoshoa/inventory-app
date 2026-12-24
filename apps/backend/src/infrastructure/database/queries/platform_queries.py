from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.application.ports.platform_queries import (
    IPlatformQueries,
    PaymentListRow,
    PaymentSummary,
    StoreInvitation,
    StorePerson,
    PaymentTotals,
    PlatformStoreRow,
    StoreHealth,
    StoreOwner,
)
from src.infrastructure.database.models import (
    BranchModel,
    BillingPaymentModel,
    HeldSyncChangeModel,
    PaymentRequestModel,
    ProductModel,
    SaleModel,
    StoreModel,
    UserModel,
)
from src.infrastructure.database.models.membership_model import MembershipModel
from src.infrastructure.database.models.user_invitation_model import UserInvitationModel
from src.infrastructure.database.repositories.billing_payment_repository import BillingPaymentRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository


def _aware(value):
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


def _naive(value: datetime) -> datetime:
    return value.astimezone(UTC).replace(tzinfo=None) if value.tzinfo else value


class PlatformQueries(IPlatformQueries):
    """Pocas consultas agrupadas para toda la lista (no una por tienda)."""

    def __init__(self, session: AsyncSession):
        self._session = session

    async def store_rows(self, store_id: UUID | None = None) -> list[PlatformStoreRow]:
        stores_q = select(StoreModel)
        if store_id is not None:
            stores_q = stores_q.where(StoreModel.id == store_id)
        stores = list((await self._session.execute(stores_q)).scalars())
        if not stores:
            return []
        ids = [s.id for s in stores]

        owners: dict[UUID, list[StoreOwner]] = {}
        users: dict[UUID, int] = {}
        # Personas de cada negocio por membresía (Fase 2: alguien puede estar en varios).
        for user, membership in (
            await self._session.execute(
                select(UserModel, MembershipModel)
                .join(MembershipModel, MembershipModel.user_id == UserModel.id)
                .where(MembershipModel.store_id.in_(ids), MembershipModel.is_active.is_(True))
            )
        ).all():
            users[membership.store_id] = users.get(membership.store_id, 0) + 1
            if membership.role == "owner":
                owners.setdefault(membership.store_id, []).append(StoreOwner(user.full_name, user.email))

        last_payment = {}
        payments = (
            await self._session.execute(
                select(BillingPaymentModel)
                .where(BillingPaymentModel.store_id.in_(ids), BillingPaymentModel.status == "confirmed")
                .order_by(BillingPaymentModel.created_at.desc())
            )
        ).scalars()
        for payment in payments:
            last_payment.setdefault(payment.store_id, BillingPaymentRepository._to_entity(payment))

        open_requests = dict(
            (
                await self._session.execute(
                    select(PaymentRequestModel.store_id, PaymentRequestModel.requested_at).where(
                        PaymentRequestModel.store_id.in_(ids), PaymentRequestModel.status == "open"
                    )
                )
            ).all()
        )
        last_sales = dict(
            (
                await self._session.execute(
                    select(SaleModel.store_id, func.max(SaleModel.created_at))
                    .where(SaleModel.store_id.in_(ids), SaleModel.deleted_at.is_(None))
                    .group_by(SaleModel.store_id)
                )
            ).all()
        )
        # Fase 5a: sucursales activas (la Principal cuenta), para el precio con extras.
        branches = dict(
            (
                await self._session.execute(
                    select(BranchModel.store_id, func.count())
                    .where(BranchModel.store_id.in_(ids), BranchModel.is_active.is_(True))
                    .group_by(BranchModel.store_id)
                )
            ).all()
        )
        from src.infrastructure.database.repositories.addon_repository import AddonRepository

        addons = await AddonRepository(self._session).charged_by_store(ids)
        return [
            PlatformStoreRow(
                store=StoreRepository._to_entity(model),
                created_at=_aware(model.created_at),
                owners=owners.get(model.id, []),
                last_payment=last_payment.get(model.id),
                open_request_at=_aware(open_requests.get(model.id)),
                last_sale_at=_aware(last_sales.get(model.id)),
                users=users.get(model.id, 0),
                active_branches=max(1, int(branches.get(model.id, 1))),
                addons=addons.get(model.id, ()),
            )
            for model in stores
        ]

    async def store_health(self, store_id: UUID) -> StoreHealth:
        since = _naive(datetime.now(UTC) - timedelta(days=30))
        products = await self._session.scalar(
            select(func.count()).select_from(ProductModel).where(
                ProductModel.store_id == store_id, ProductModel.deleted_at.is_(None)
            )
        )
        sales = await self._session.scalar(
            select(func.count()).select_from(SaleModel).where(
                SaleModel.store_id == store_id, SaleModel.deleted_at.is_(None), SaleModel.created_at >= since
            )
        )
        last_sale = await self._session.scalar(
            select(func.max(SaleModel.created_at)).where(SaleModel.store_id == store_id, SaleModel.deleted_at.is_(None))
        )
        users = await self._session.scalar(
            select(func.count())
            .select_from(MembershipModel)
            .where(MembershipModel.store_id == store_id, MembershipModel.is_active.is_(True))
        )
        return StoreHealth(int(products or 0), int(sales or 0), int(users or 0), _aware(last_sale))

    async def store_people(self, store_id: UUID) -> tuple[list[StorePerson], list[StoreInvitation]]:
        users = await self._session.execute(
            select(UserModel, MembershipModel)
            .join(MembershipModel, MembershipModel.user_id == UserModel.id)
            .where(MembershipModel.store_id == store_id)
            .order_by(MembershipModel.created_at, UserModel.created_at)
        )
        people = [
            StorePerson(
                full_name=u.full_name,
                email=u.email,
                role=m.role or "cashier",
                is_active=bool(m.is_active),
                last_login_at=_aware(u.last_login_at),
                created_at=_aware(m.created_at),
            )
            for u, m in users.all()
        ]
        now = _naive(datetime.now(UTC))
        pending = await self._session.execute(
            select(UserInvitationModel)
            .where(
                UserInvitationModel.store_id == store_id,
                UserInvitationModel.status == "pending",
                UserInvitationModel.expires_at > now,
            )
            .order_by(UserInvitationModel.created_at)
        )
        invitations = [
            StoreInvitation(
                email=i.email,
                role=i.role,
                sent_at=_aware(i.last_sent_at or i.created_at),
                expires_at=_aware(i.expires_at),
            )
            for i in pending.scalars()
        ]
        # Primero el dueño, después el resto en orden de llegada.
        people.sort(key=lambda p: p.role != "owner")
        return people, invitations

    async def held_sales(self, store_id: UUID) -> int:
        count = await self._session.scalar(
            select(func.count()).select_from(HeldSyncChangeModel).where(
                HeldSyncChangeModel.store_id == store_id, HeldSyncChangeModel.status == "held"
            )
        )
        return int(count or 0)

    async def payments_between(self, start: datetime, end: datetime) -> PaymentTotals:
        row = (
            await self._session.execute(
                select(func.count(), func.coalesce(func.sum(BillingPaymentModel.amount), 0)).where(
                    BillingPaymentModel.status == "confirmed",
                    BillingPaymentModel.paid_at >= _naive(start),
                    BillingPaymentModel.paid_at < _naive(end),
                )
            )
        ).one()
        return PaymentTotals(int(row[0]), Decimal(str(row[1])).quantize(Decimal("0.01")))

    async def payment_summary(self, start: datetime, end: datetime) -> PaymentSummary:
        result = await self._session.execute(
            select(
                BillingPaymentModel.status,
                func.count(),
                func.coalesce(func.sum(BillingPaymentModel.amount), 0),
            )
            .where(BillingPaymentModel.paid_at >= _naive(start), BillingPaymentModel.paid_at < _naive(end))
            .group_by(BillingPaymentModel.status)
        )
        counts = {status: (int(n), Decimal(str(total))) for status, n, total in result.all()}
        voided = counts.pop("voided", (0, Decimal(0)))[0]
        return PaymentSummary(
            confirmed_count=sum(n for n, _ in counts.values()),
            total_amount=sum((t for _, t in counts.values()), Decimal(0)).quantize(Decimal("0.01")),
            voided_count=voided,
        )

    async def store_names(self, ids: set[UUID]) -> dict[UUID, str]:
        if not ids:
            return {}
        result = await self._session.execute(select(StoreModel.id, StoreModel.name).where(StoreModel.id.in_(ids)))
        return {store_id: name for store_id, name in result.all()}

    async def payment_list(self, start: datetime, end: datetime, limit: int = 2000) -> list[PaymentListRow]:
        result = await self._session.execute(
            select(BillingPaymentModel, StoreModel.name)
            .join(StoreModel, StoreModel.id == BillingPaymentModel.store_id)
            .where(BillingPaymentModel.paid_at >= _naive(start), BillingPaymentModel.paid_at < _naive(end))
            .order_by(BillingPaymentModel.paid_at.desc(), BillingPaymentModel.created_at.desc())
            .limit(limit)
        )
        return [
            PaymentListRow(payment=BillingPaymentRepository._to_entity(model), store_name=name)
            for model, name in result.all()
        ]
