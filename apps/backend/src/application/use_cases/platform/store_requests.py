"""Otro negocio para la misma cuenta, más sucursales o una función (Fase 5c, §14.12.6).

- El dueño **pide**; no hay ruta para que cree un negocio solo.
- La plataforma **aprueba o rechaza** (con motivo) y, para un negocio nuevo, lo **crea** con
  sus días de prueba (0 a 90) o sin prueba y N días para pagar el primer mes.
- Crear lleva una clave: un doble toque no crea dos negocios. La solicitud y el alta van en
  la misma transacción.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.domain.entities import features as feature_catalog
from src.domain.entities.store import Store
from src.domain.entities.store_request import (
    DEFAULT_PAY_DAYS,
    KIND_FEATURE,
    KIND_MORE_BRANCHES,
    KIND_NEW_STORE,
    MAX_OPEN_PER_USER,
    MAX_PAY_DAYS,
    MAX_TRIAL_DAYS,
    REQUEST_KINDS,
    STATUS_APPROVED,
    STATUS_REJECTED,
    StoreRequest,
)


def _clean(value: str | None, limit: int) -> str | None:
    value = (value or "").strip()
    return value[:limit] or None


@dataclass
class NewRequestInput:
    store_id: UUID
    user_id: UUID
    user_email: str
    kind: str
    store_name: str | None = None
    business_type: str | None = None
    city: str | None = None
    feature_key: str | None = None
    branches_wanted: int | None = None
    note: str | None = None


class CreateStoreRequestUseCase:
    def __init__(self, request_repo):
        self._requests = request_repo

    async def execute(self, data: NewRequestInput) -> StoreRequest:
        if data.kind not in REQUEST_KINDS:
            raise ApplicationError("Tipo de solicitud no válido")
        name = _clean(data.store_name, 120)
        if data.kind == KIND_NEW_STORE and (name is None or len(name) < 3):
            raise ApplicationError("Escribe el nombre del negocio nuevo")
        if data.kind == KIND_FEATURE and data.feature_key not in {f.key for f in feature_catalog.CATALOG}:
            raise ApplicationError("Elige una función del catálogo")
        if data.kind == KIND_MORE_BRANCHES and not (data.branches_wanted and 1 <= data.branches_wanted <= 50):
            raise ApplicationError("¿Cuántas sucursales más? (1 a 50)")
        if await self._requests.open_count(data.user_id) >= MAX_OPEN_PER_USER:
            raise ConflictError(f"Ya tienes {MAX_OPEN_PER_USER} solicitudes abiertas. Espera a que las respondamos.")
        request = StoreRequest.create(
            user_id=data.user_id,
            user_email=data.user_email,
            kind=data.kind,
            store_id=data.store_id,
            store_name=name if data.kind == KIND_NEW_STORE else None,
            business_type=_clean(data.business_type, 80),
            city=_clean(data.city, 80),
            feature_key=data.feature_key if data.kind == KIND_FEATURE else None,
            branches_wanted=data.branches_wanted if data.kind == KIND_MORE_BRANCHES else None,
            note=_clean(data.note, 500),
        )
        await self._requests.add_if_new(request)
        return request


class DecideStoreRequestUseCase:
    """Rechazar (con motivo) o marcar aprobada una solicitud de sucursales o de función, después
    de hacer el cambio. Un negocio nuevo se aprueba creándolo."""

    def __init__(self, request_repo):
        self._requests = request_repo

    async def execute(self, request_id: UUID, *, approve: bool, note: str, by_email: str) -> StoreRequest:
        if len(note.strip()) < 3:
            raise ApplicationError("Escribe el motivo (lo ve el dueño)")
        request = await self._requests.get_for_update(request_id)
        if request is None:
            raise NotFoundError("Solicitud no encontrada")
        if not request.is_open:
            raise ConflictError("Esa solicitud ya fue respondida")
        if approve and request.kind == KIND_NEW_STORE:
            raise ConflictError("Un negocio nuevo se aprueba creándolo")
        await self._requests.decide(
            request_id, status=STATUS_APPROVED if approve else STATUS_REJECTED, note=note.strip(), by_email=by_email
        )
        return await self._requests.get(request_id)


@dataclass
class CreateStoreForAccountInput:
    store_name: str
    plan_code: str
    trial_days: int
    reason: str
    idempotency_key: str
    by_email: str
    request_id: UUID | None = None
    owner_email: str | None = None
    pay_days: int = DEFAULT_PAY_DAYS
    custom_price: Decimal | None = None


@dataclass
class CreatedStore:
    store: Store
    owner_id: UUID
    owner_email: str
    already_applied: bool
    request_id: UUID | None


def start_billing(store: Store, trial_days: int, pay_days: int, now: datetime) -> None:
    """Prueba de N días, o sin prueba: el primer mes vence hoy con N días para pagarlo (como una
    gracia); después pasa a consulta. Al pagar, el mes corre desde el día del alta."""
    if not 0 <= trial_days <= MAX_TRIAL_DAYS:
        raise ApplicationError(f"Los días de prueba van de 0 a {MAX_TRIAL_DAYS}")
    if trial_days > 0:
        store.subscription_status = "trial"
        store.trial_expires_at = now + timedelta(days=trial_days)
        return
    if not 1 <= pay_days <= MAX_PAY_DAYS:
        raise ApplicationError(f"Los días para pagar van de 1 a {MAX_PAY_DAYS}")
    store.subscription_status = "past_due"
    store.trial_expires_at = None
    store.next_billing_date = now
    store.grace_period_started_at = now
    store.grace_ends_at = now + timedelta(days=pay_days)


class CreateStoreForAccountUseCase:
    def __init__(self, store_repo, user_repo, membership_repo, request_repo, plan_repo):
        self._stores = store_repo
        self._users = user_repo
        self._memberships = membership_repo
        self._requests = request_repo
        self._plans = plan_repo

    async def execute(self, data: CreateStoreForAccountInput, now: datetime | None = None) -> CreatedStore:
        now = now or datetime.now(UTC)
        done = await self._requests.by_key(data.idempotency_key)
        if done is not None and done.created_store_id is not None:
            store = await self._stores.get_by_id(done.created_store_id)
            return CreatedStore(store, done.user_id, done.user_email, True, done.id)

        name = (data.store_name or "").strip()
        if not 3 <= len(name) <= 120:
            raise ApplicationError("El nombre del negocio debe tener entre 3 y 120 letras")
        if len(data.reason.strip()) < 3:
            raise ApplicationError("Escribe el motivo")
        plan = (await self._plans.current()).get(data.plan_code)
        if plan is None or getattr(plan, "retired_at", None) is not None:
            raise ApplicationError("Elige un plan vigente")

        request = None
        if data.request_id is not None:
            request = await self._requests.get_for_update(data.request_id)
            if request is None:
                raise NotFoundError("Solicitud no encontrada")
            if request.kind != KIND_NEW_STORE:
                raise ConflictError("Esa solicitud no es de un negocio nuevo")
            if not request.is_open:
                raise ConflictError("Esa solicitud ya fue respondida")
            user = await self._users.get_by_id(request.user_id)
        else:
            email = (data.owner_email or "").strip().lower()
            if not email:
                raise ApplicationError("Indica el correo del dueño")
            user = await self._users.get_by_email(email)
        if user is None or not user.is_active:
            raise NotFoundError("No hay una cuenta activa con ese correo")
        memberships = await self._memberships.list_for_user(user.id)
        if not any(m.role == "owner" and m.is_active for m in memberships) and user.role != "owner":
            raise ConflictError("Esa cuenta no es dueña de ningún negocio")

        store = Store.create(name)
        store.plan_code = plan.code
        if data.custom_price is not None:
            store.custom_price = data.custom_price
            store.custom_price_reason = data.reason.strip()
        start_billing(store, data.trial_days, data.pay_days, now)
        store = await self._stores.save(store)
        await self._memberships.add(user.id, store.id, "owner")

        if request is not None:
            if not await self._requests.decide(
                request.id,
                status=STATUS_APPROVED,
                note=data.reason.strip(),
                by_email=data.by_email,
                created_store_id=store.id,
                idempotency_key=data.idempotency_key,
            ):
                raise ConflictError("Esa solicitud ya fue respondida")
            request_id = request.id
        else:
            record = StoreRequest.create(
                user_id=user.id,
                user_email=user.email,
                kind=KIND_NEW_STORE,
                store_name=name,
                status=STATUS_APPROVED,
                decision_note=data.reason.strip(),
                decided_by_email=data.by_email,
                decided_at=now,
                created_store_id=store.id,
                idempotency_key=data.idempotency_key,
            )
            if not await self._requests.add_if_new(record):
                # Otro toque con la misma clave ganó: se deshace todo este alta.
                raise ConflictError("Ese negocio ya se está creando. Recarga la página.")
            request_id = record.id
        return CreatedStore(store, user.id, user.email, False, request_id)
