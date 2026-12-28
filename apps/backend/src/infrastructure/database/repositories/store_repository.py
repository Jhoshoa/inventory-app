from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.domain.entities.store import Store
from src.domain.entities.store_permissions import clean_cashier_permissions
from src.domain.repositories.store_repository import IStoreRepository
from src.infrastructure.database.models.store_model import StoreModel


def _naive_if_aware(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is not None:
        return dt.replace(tzinfo=None)
    return dt


def _aware_if_naive(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt



def _access_change_values(access_status: str) -> dict:
    now = datetime.now(UTC).replace(tzinfo=None)
    if access_status == "suspended":
        # El corte no se mueve si ya estaba (p. ej. lo fijo el trabajo diario).
        return {"suspended_at": now, "read_only_since": func.coalesce(StoreModel.read_only_since, now)}
    if access_status == "active":
        return {"suspended_at": None, "archived_at": None, "read_only_since": None}
    return {}

class StoreRepository(IStoreRepository):
    def __init__(self, session: AsyncSession):
        self._session = session

    async def save(self, store: Store) -> Store:
        model = await self._session.get(StoreModel, store.id)
        if model is None:
            model = StoreModel(id=store.id)
            self._session.add(model)
        model.name = store.name
        model.address = store.address
        model.phone = store.phone
        model.is_active = store.is_active
        model.timezone = store.timezone
        model.country = store.country
        model.currency = store.currency
        model.locale = store.locale
        model.first_business_date = store.first_business_date
        model.trial_expires_at = _naive_if_aware(store.trial_expires_at)
        model.access_status = store.access_status
        model.suspended_at = _naive_if_aware(store.suspended_at)
        model.archived_at = _naive_if_aware(store.archived_at)
        model.read_only_since = _naive_if_aware(store.read_only_since)
        model.subscription_status = store.subscription_status
        model.next_billing_date = _naive_if_aware(store.next_billing_date)
        model.grace_period_started_at = _naive_if_aware(store.grace_period_started_at)
        model.grace_ends_at = _naive_if_aware(store.grace_ends_at)
        model.subscription_started_at = _naive_if_aware(store.subscription_started_at)
        model.billing_email = store.billing_email
        model.billing_nit = store.billing_nit
        model.billing_razon_social = store.billing_razon_social
        model.billing_exempt = store.billing_exempt
        model.billing_exempt_reason = store.billing_exempt_reason
        model.plan_code = store.plan_code
        model.custom_price = store.custom_price
        model.custom_price_reason = store.custom_price_reason
        model.allow_percentage_discount = store.allow_percentage_discount
        model.max_percentage_discount = store.max_percentage_discount
        model.allow_manual_discount = store.allow_manual_discount
        model.max_manual_discount_amount = store.max_manual_discount_amount
        model.allow_cashier_discount_override = store.allow_cashier_discount_override
        model.cashier_permissions = clean_cashier_permissions(store.cashier_permissions)
        model.default_alert_days = store.default_alert_days
        model.storefront_enabled = store.storefront_enabled
        model.storefront_slug = store.storefront_slug
        model.storefront_tier = store.storefront_tier
        model.storefront_logo_url = store.storefront_logo_url
        model.storefront_banner_url = store.storefront_banner_url
        model.storefront_color_primary = store.storefront_color_primary
        model.storefront_color_secondary = store.storefront_color_secondary
        model.storefront_description = store.storefront_description
        model.storefront_whatsapp = store.storefront_whatsapp
        model.storefront_payment_qr_url = store.storefront_payment_qr_url
        model.storefront_payment_instructions = store.storefront_payment_instructions
        model.storefront_settings = store.storefront_settings
        await self._session.flush()
        return store

    async def get_by_id(self, store_id: UUID) -> Store | None:
        # No filtra por is_active: una tienda suspendida sigue existiendo y debe
        # poder recuperarse para que el llamador decida el bloqueo explicitamente
        # (ver Store.is_access_restricted). Filtrar aca causaba que "store is None"
        # se confundiera con "tienda suspendida", saltando el chequeo de acceso
        # en varios puntos (login, refresh, contexto de usuario).
        model = await self._session.get(StoreModel, store_id)
        if model is None:
            return None
        return self._to_entity(model)

    async def get_by_storefront_slug(self, slug: str) -> Store | None:
        result = await self._session.execute(
            select(StoreModel).where(StoreModel.storefront_slug == slug)
        )
        model = result.scalar_one_or_none()
        if model is None:
            return None
        return self._to_entity(model)

    async def storefront_slug_exists(self, slug: str, exclude_store_id: UUID | None = None) -> bool:
        filters = [StoreModel.storefront_slug == slug]
        if exclude_store_id is not None:
            filters.append(StoreModel.id != exclude_store_id)
        result = await self._session.execute(
            select(func.count()).select_from(StoreModel).where(*filters)
        )
        return int(result.scalar_one()) > 0

    async def set_first_business_date(self, store_id: UUID, first_business_date: date) -> None:
        await self._session.execute(
            update(StoreModel)
            .where(StoreModel.id == store_id, StoreModel.first_business_date.is_(None))
            .values(first_business_date=first_business_date)
        )
        await self._session.flush()

    async def lock_for_locale_change(self, store_id: UUID) -> tuple[Store, bool] | None:
        from src.infrastructure.database.models.sale_model import SaleModel

        model = (
            await self._session.execute(select(StoreModel).where(StoreModel.id == store_id).with_for_update())
        ).scalar_one_or_none()
        if model is None:
            return None
        has_sales = (
            await self._session.execute(select(SaleModel.id).where(SaleModel.store_id == store_id).limit(1))
        ).first() is not None
        return self._to_entity(model), has_sales

    async def set_locale(self, store_id: UUID, country: str, currency: str, locale: str, timezone: str) -> None:
        # Solo estas columnas: no pisa lo que otro guardado de Configuración cambie a la vez.
        await self._session.execute(
            update(StoreModel)
            .where(StoreModel.id == store_id)
            .values(country=country, currency=currency, locale=locale, timezone=timezone)
        )
        await self._session.flush()

    async def list_by_expired_trial(self, cutoff: datetime) -> list[Store]:
        stmt = (
            select(StoreModel)
            .where(
                StoreModel.subscription_status == "trial",
                StoreModel.trial_expires_at.isnot(None),
                StoreModel.trial_expires_at < _naive_if_aware(cutoff),
                StoreModel.access_status == "active",
                StoreModel.billing_exempt.is_(False),
            )
        )
        result = await self._session.execute(stmt)
        return [self._to_entity(row) for row in result.scalars()]

    async def list_past_due(self) -> list[Store]:
        """Tiendas en mora que aun no pasaron a consulta (el corte se decide con la regla de acceso)."""
        stmt = select(StoreModel).where(
            StoreModel.subscription_status == "past_due",
            StoreModel.access_status == "active",
            StoreModel.billing_exempt.is_(False),
        )
        result = await self._session.execute(stmt)
        return [self._to_entity(row) for row in result.scalars()]

    async def list_for_billing_notices(self) -> list[Store]:
        """Tiendas que pueden recibir avisos de cobro: ni bloqueadas ni archivadas."""
        stmt = select(StoreModel).where(
            StoreModel.access_status.in_(("active", "suspended")),
            StoreModel.archived_at.is_(None),
            # B2: a quien pidió borrar su cuenta no se le piden pagos.
            StoreModel.deletion_requested_at.is_(None),
            StoreModel.billing_exempt.is_(False),
        )
        result = await self._session.execute(stmt)
        return [self._to_entity(row) for row in result.scalars()]

    async def list_overdue_active(self, now: datetime) -> list[Store]:
        """Suscripciones pagadas cuya fecha de cobro ya paso (pasan a mora)."""
        stmt = select(StoreModel).where(
            StoreModel.subscription_status == "active",
            StoreModel.access_status == "active",
            StoreModel.next_billing_date.isnot(None),
            StoreModel.next_billing_date <= _naive_if_aware(now),
            StoreModel.billing_exempt.is_(False),
        )
        result = await self._session.execute(stmt)
        return [self._to_entity(row) for row in result.scalars()]

    async def list_by_past_due_expired(self, cutoff: datetime) -> list[Store]:
        stmt = (
            select(StoreModel)
            .where(
                StoreModel.subscription_status == "past_due",
                StoreModel.grace_period_started_at.isnot(None),
                StoreModel.grace_period_started_at < _naive_if_aware(cutoff),
                StoreModel.access_status == "active",
                StoreModel.billing_exempt.is_(False),
            )
        )
        result = await self._session.execute(stmt)
        return [self._to_entity(row) for row in result.scalars()]

    async def set_trial_end(self, store_id: UUID, trial_expires_at: datetime) -> None:
        await self._session.execute(
            update(StoreModel)
            .where(StoreModel.id == store_id)
            .values(trial_expires_at=_naive_if_aware(trial_expires_at))
        )
        await self._session.flush()

    async def update_access_status(self, store_id: UUID, access_status: str) -> None:
        values: dict = {
            "access_status": access_status,
            "is_active": (access_status == "active"),
        }
        values.update(_access_change_values(access_status))
        await self._session.execute(
            update(StoreModel).where(StoreModel.id == store_id).values(**values)
        )
        await self._session.flush()

    async def batch_update_expired(
        self,
        store_ids: list[UUID],
        access_status: str,
        subscription_status: str,
    ) -> None:
        if not store_ids:
            return
        values: dict = {
            "access_status": access_status,
            "subscription_status": subscription_status,
            "is_active": (access_status == "active"),
        }
        values.update(_access_change_values(access_status))
        await self._session.execute(
            update(StoreModel).where(StoreModel.id.in_(store_ids)).values(**values)
        )
        await self._session.flush()

    async def mark_read_only_since(self, store_id: UUID, since: datetime) -> None:
        """Guarda el corte exacto si la tienda aun no tiene uno (no lo mueve)."""
        await self._session.execute(
            update(StoreModel)
            .where(StoreModel.id == store_id, StoreModel.read_only_since.is_(None))
            .values(read_only_since=_naive_if_aware(since))
        )
        await self._session.flush()

    async def list_by_suspended_before(self, cutoff: datetime) -> list[Store]:
        stmt = select(StoreModel).where(
            StoreModel.access_status == "suspended",
            StoreModel.suspended_at.isnot(None),
            StoreModel.suspended_at < _naive_if_aware(cutoff),
            StoreModel.billing_exempt.is_(False),
        )
        result = await self._session.execute(stmt)
        return [self._to_entity(row) for row in result.scalars()]

    async def created_at(self, store_id: UUID) -> datetime | None:
        """Desde cuándo existe (B2: la exportación recorre la historia desde ahí)."""
        value = (await self._session.execute(select(StoreModel.created_at).where(StoreModel.id == store_id))).scalar()
        return _aware_if_naive(value)

    async def set_deletion_requested(self, store_ids: list[UUID], when: datetime | None) -> None:
        """B2: marca (o desmarca con None) las tiendas de un pedido de borrado: solo lectura."""
        if not store_ids:
            return
        await self._session.execute(
            update(StoreModel)
            .where(StoreModel.id.in_(store_ids), StoreModel.deleted_at.is_(None))
            .values(deletion_requested_at=_naive_if_aware(when))
        )
        await self._session.flush()

    async def batch_archive(self, store_ids: list[UUID]) -> None:
        if not store_ids:
            return
        await self._session.execute(
            update(StoreModel)
            .where(StoreModel.id.in_(store_ids))
            .values(access_status="archived", archived_at=datetime.now(UTC).replace(tzinfo=None))
        )
        await self._session.flush()

    async def update_subscription(
        self,
        store_id: UUID,
        *,
        subscription_status: str | None = None,
        next_billing_date: datetime | None = None,
        grace_period_started_at: datetime | None = None,
        grace_ends_at: datetime | None = None,
        clear_grace_period: bool = False,
        billing_email: str | None = None,
        billing_nit: str | None = None,
        billing_razon_social: str | None = None,
    ) -> None:
        values: dict = {}
        if clear_grace_period:
            values["grace_ends_at"] = None
        elif grace_ends_at is not None:
            values["grace_ends_at"] = _naive_if_aware(grace_ends_at)
        if subscription_status is not None:
            values["subscription_status"] = subscription_status
        if next_billing_date is not None:
            values["next_billing_date"] = _naive_if_aware(next_billing_date)
        if clear_grace_period:
            values["grace_period_started_at"] = None
        elif grace_period_started_at is not None:
            values["grace_period_started_at"] = _naive_if_aware(grace_period_started_at)
        if billing_email is not None:
            values["billing_email"] = billing_email
        if billing_nit is not None:
            values["billing_nit"] = billing_nit
        if billing_razon_social is not None:
            values["billing_razon_social"] = billing_razon_social
        if not values:
            return
        await self._session.execute(
            update(StoreModel).where(StoreModel.id == store_id).values(**values)
        )
        await self._session.flush()

    async def restore_billing_state(self, store_id: UUID, state: dict) -> None:
        """Vuelve el cobro y el acceso a una foto anterior (anular un pago)."""
        values = {
            key: (_naive_if_aware(value) if isinstance(value, datetime) else value)
            for key, value in state.items()
        }
        await self._session.execute(update(StoreModel).where(StoreModel.id == store_id).values(**values))
        await self._session.flush()

    async def set_billing_exempt(
        self,
        store_id: UUID,
        *,
        exempt: bool,
        reason: str | None,
        next_billing_date: datetime | None,
    ) -> None:
        """Marca o quita la exencion. Exenta: al dia, sin gracia ni fecha de
        cobro. Al quitarla vuelve a tener fecha de cobro."""
        values: dict = {
            "billing_exempt": exempt,
            "billing_exempt_reason": reason if exempt else None,
            "subscription_status": "active",
            "grace_period_started_at": None,
            "grace_ends_at": None,
            "next_billing_date": _naive_if_aware(next_billing_date),
        }
        await self._session.execute(update(StoreModel).where(StoreModel.id == store_id).values(**values))
        await self._session.flush()

    async def set_plan(
        self,
        store_id: UUID,
        *,
        plan_code: str,
        custom_price: Decimal | None,
        custom_price_reason: str | None,
    ) -> None:
        await self._session.execute(
            update(StoreModel)
            .where(StoreModel.id == store_id)
            .values(
                plan_code=plan_code,
                custom_price=custom_price,
                custom_price_reason=custom_price_reason if custom_price is not None else None,
            )
        )
        await self._session.flush()

    async def keep_price(self, plan_code: str, price: Decimal, reason: str) -> list[UUID]:
        """Al subir el precio de un plan con "mantener a las actuales": esas tiendas quedan
        con el precio de antes como precio especial. Las exentas, archivadas y las que ya
        tienen precio especial no cambian."""
        result = await self._session.execute(
            select(StoreModel.id).where(
                StoreModel.plan_code == plan_code,
                StoreModel.custom_price.is_(None),
                StoreModel.billing_exempt.is_(False),
                StoreModel.access_status != "archived",
            )
        )
        ids = list(result.scalars())
        if ids:
            await self._session.execute(
                update(StoreModel)
                .where(StoreModel.id.in_(ids))
                .values(custom_price=price, custom_price_reason=reason)
            )
            await self._session.flush()
        return ids

    @staticmethod
    def _to_entity(model: StoreModel) -> Store:
        return Store(
            id=model.id,
            name=model.name,
            address=model.address,
            phone=model.phone,
            is_active=model.is_active,
            timezone=model.timezone or "America/La_Paz",
            country=model.country or "BO",
            currency=model.currency or "BOB",
            locale=model.locale or "es-BO",
            first_business_date=model.first_business_date,
            trial_expires_at=_aware_if_naive(model.trial_expires_at),
            access_status=model.access_status,
            suspended_at=_aware_if_naive(model.suspended_at),
            archived_at=_aware_if_naive(model.archived_at),
            deletion_requested_at=_aware_if_naive(model.deletion_requested_at),
            deleted_at=_aware_if_naive(model.deleted_at),
            read_only_since=_aware_if_naive(model.read_only_since),
            subscription_status=model.subscription_status,
            next_billing_date=_aware_if_naive(model.next_billing_date),
            grace_period_started_at=_aware_if_naive(model.grace_period_started_at),
            grace_ends_at=_aware_if_naive(model.grace_ends_at),
            subscription_started_at=_aware_if_naive(model.subscription_started_at),
            billing_email=model.billing_email,
            billing_nit=model.billing_nit,
            billing_razon_social=model.billing_razon_social,
            billing_exempt=bool(model.billing_exempt),
            billing_exempt_reason=model.billing_exempt_reason,
            plan_code=model.plan_code or "standard",
            custom_price=Decimal(model.custom_price) if model.custom_price is not None else None,
            custom_price_reason=model.custom_price_reason,
            allow_percentage_discount=bool(model.allow_percentage_discount),
            max_percentage_discount=model.max_percentage_discount or Decimal(0),
            allow_manual_discount=bool(model.allow_manual_discount),
            max_manual_discount_amount=model.max_manual_discount_amount or Decimal(0),
            allow_cashier_discount_override=bool(model.allow_cashier_discount_override),
            cashier_permissions=clean_cashier_permissions(model.cashier_permissions),
            default_alert_days=model.default_alert_days if model.default_alert_days is not None else 5,
            storefront_enabled=bool(model.storefront_enabled),
            storefront_slug=model.storefront_slug,
            storefront_tier=model.storefront_tier or "none",
            storefront_logo_url=model.storefront_logo_url,
            storefront_banner_url=model.storefront_banner_url,
            storefront_color_primary=model.storefront_color_primary,
            storefront_color_secondary=model.storefront_color_secondary,
            storefront_description=model.storefront_description,
            storefront_whatsapp=model.storefront_whatsapp,
            storefront_payment_qr_url=model.storefront_payment_qr_url,
            storefront_payment_instructions=model.storefront_payment_instructions,
            storefront_settings=model.storefront_settings,
        )
