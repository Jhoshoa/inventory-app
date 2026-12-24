"""Planes y precios (PLAN de plataforma §6.6).

- Cambiar un precio agrega una fila vigente desde ahora: lo cobrado no cambia.
- "Mantener el precio a las tiendas actuales": esas tiendas quedan con el precio de
  antes como precio especial; el nuevo precio es para las tiendas nuevas.
- El precio especial de una tienda reemplaza el de su plan.
"""

from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID, uuid4

from src.application.exceptions import ApplicationError, ConflictError, NotFoundError
from src.domain.entities.billing_audit_log import BillingAuditLogEntry
from src.domain.entities.features import CATALOG, CATALOG_BY_KEY
from src.domain.entities.plan import MULTI_BRANCH, STANDARD, Plan, plan_code_from_name
from src.domain.repositories.billing_audit_log_repository import IBillingAuditLogRepository
from src.domain.repositories.plan_repository import IPlanRepository
from src.domain.repositories.store_repository import IStoreRepository

CENTS = Decimal("0.01")
MAX_PRICE = Decimal("100000")
# Fase 5a: tope de sucursales de un plan nuevo con Multi-sucursal (D-B11), si no se elige.
DEFAULT_BRANCHES_MAX = 5
MAX_ACTIVE_PLANS = 20


def _money(value: Decimal | None) -> Decimal | None:
    return None if value is None else Decimal(value).quantize(CENTS)


@dataclass
class PlanItem:
    plan: Plan
    stores: int
    custom_price_stores: int
    # Las que "mantener el precio" dejaría con el precio de antes (pagan el del plan).
    plan_price_stores: int
    history: list[Plan] = field(default_factory=list)


class ListPlansUseCase:
    def __init__(self, plan_repo: IPlanRepository, store_rows_loader):
        self._plans = plan_repo
        self._rows = store_rows_loader

    async def execute(self) -> list[PlanItem]:
        plans = await self._plans.current()
        rows = await self._rows()
        items = []
        for code, plan in plans.items():
            on_plan = [r.store for r in rows if r.store.plan_code == code and r.store.access_status != "archived"]
            items.append(
                PlanItem(
                    plan=plan,
                    stores=len(on_plan),
                    custom_price_stores=sum(1 for s in on_plan if s.custom_price is not None and not s.billing_exempt),
                    plan_price_stores=sum(1 for s in on_plan if s.custom_price is None and not s.billing_exempt),
                    history=await self._plans.history(code, limit=10),
                )
            )
        # Primero los que están a la venta, después por precio; los retirados al final.
        items.sort(key=lambda i: (i.plan.retired_at is not None, not i.plan.is_public, i.plan.monthly_price))
        return items


@dataclass
class UpdatePlanInput:
    code: str
    reason: str
    actor_email: str
    name: str | None = None
    monthly_price: Decimal | None = None
    extra_branch_price: Decimal | None = None
    clear_extra_branch_price: bool = False
    # Fase 5a: None = no cambiar; `set_branches_max` con None quita el tope.
    branches_included: int | None = None
    branches_max: int | None = None
    set_branches_max: bool = False
    is_public: bool | None = None
    description: str | None = None
    # Claves de funciones incluidas; None = no cambiar.
    features: list[str] | None = None
    keep_current_prices: bool = False


@dataclass
class UpdatePlanResult:
    changed: bool
    before: Plan
    after: Plan
    kept_store_ids: list[UUID] = field(default_factory=list)


class UpdatePlanUseCase:
    def __init__(self, plan_repo: IPlanRepository, store_repo: IStoreRepository):
        self._plans = plan_repo
        self._stores = store_repo

    async def execute(self, data: UpdatePlanInput) -> UpdatePlanResult:
        current = (await self._plans.current()).get(data.code)
        if current is None:
            raise NotFoundError("Plan no encontrado")
        if current.retired_at is not None:
            raise ConflictError("Ese plan está retirado")
        price = _money(data.monthly_price) if data.monthly_price is not None else current.monthly_price
        if price < 0 or price > MAX_PRICE:
            raise ApplicationError("El precio debe estar entre 0 y 100000")
        extra = current.extra_branch_price
        if data.clear_extra_branch_price:
            extra = None
        elif data.extra_branch_price is not None:
            extra = _money(data.extra_branch_price)
        included = data.branches_included if data.branches_included is not None else current.branches_included
        cap = data.branches_max if data.set_branches_max else current.branches_max
        _check_branches(included, cap)
        features = list(current.features)
        if data.features is not None:
            unknown = sorted(set(data.features) - set(CATALOG_BY_KEY))
            if unknown:
                raise ApplicationError(f"Funciones desconocidas: {', '.join(unknown)}")
            # En el orden del catálogo, sin repetir.
            features = [f.key for f in CATALOG if f.key in set(data.features)]

        now = datetime.now(UTC)
        new = replace(
            current,
            name=(data.name or current.name).strip(),
            monthly_price=price,
            extra_branch_price=extra,
            branches_included=included,
            branches_max=cap,
            is_public=current.is_public if data.is_public is None else data.is_public,
            description=current.description if data.description is None else (data.description.strip() or None),
            features=features,
        )
        same = (
            new.name,
            new.monthly_price,
            new.extra_branch_price,
            new.branches_included,
            new.branches_max,
            new.is_public,
            new.description,
            set(new.features),
        ) == (
            current.name,
            current.monthly_price,
            current.extra_branch_price,
            current.branches_included,
            current.branches_max,
            current.is_public,
            current.description,
            set(current.features),
        )
        if same:
            return UpdatePlanResult(False, current, current)

        # Las tiendas actuales conservan el precio de antes (solo si el precio cambió).
        kept: list[UUID] = []
        if data.keep_current_prices and price != current.monthly_price:
            kept = await self._stores.keep_price(
                current.code,
                current.monthly_price,
                f"Conserva el precio anterior del plan {current.name} (cambió el {now:%d/%m/%Y})",
            )

        saved = await self._plans.add(
            Plan(
                code=new.code,
                name=new.name,
                monthly_price=new.monthly_price,
                extra_branch_price=new.extra_branch_price,
                branches_included=new.branches_included,
                branches_max=new.branches_max,
                currency=new.currency,
                is_public=new.is_public,
                description=new.description,
                features=new.features,
                effective_from=now,
                created_by_email=data.actor_email,
                created_at=now,
            )
        )
        return UpdatePlanResult(True, current, saved, kept)


@dataclass
class SetStorePlanInput:
    store_id: UUID
    reason: str
    admin_id: UUID
    admin_email: str
    plan_code: str | None = None
    # Solo si se manda: un monto pone precio especial; None lo quita.
    custom_price: Decimal | None = None
    set_custom_price: bool = False


@dataclass
class SetStorePlanResult:
    changed: bool
    plan_code: str
    custom_price: Decimal | None


class SetStorePlanUseCase:
    def __init__(
        self,
        store_repo: IStoreRepository,
        plan_repo: IPlanRepository,
        audit_repo: IBillingAuditLogRepository,
    ):
        self._stores = store_repo
        self._plans = plan_repo
        self._audit = audit_repo

    async def execute(self, data: SetStorePlanInput) -> SetStorePlanResult:
        store = await self._stores.get_by_id(data.store_id)
        if store is None:
            raise NotFoundError("Tienda no encontrada")
        plan_code = data.plan_code or store.plan_code
        plans = await self._plans.current()
        if plan_code not in plans:
            raise ApplicationError("Ese plan no existe")
        if plan_code != store.plan_code and plans[plan_code].retired_at is not None:
            raise ApplicationError("Ese plan está retirado: elige otro")
        custom = store.custom_price
        if data.set_custom_price:
            custom = _money(data.custom_price)
            if custom is not None and (custom < 0 or custom > MAX_PRICE):
                raise ApplicationError("El precio especial debe estar entre 0 y 100000")
        old_custom = _money(store.custom_price)
        if plan_code == store.plan_code and custom == old_custom:
            return SetStorePlanResult(False, store.plan_code, old_custom)

        await self._stores.set_plan(
            store.id,
            plan_code=plan_code,
            custom_price=custom,
            custom_price_reason=data.reason if custom is not None else None,
        )
        await self._audit.save(
            BillingAuditLogEntry.create(
                store_id=store.id,
                changed_by=data.admin_id,
                changed_by_email=data.admin_email,
                reason="plan_changed",
                old_values={"plan_code": store.plan_code, "custom_price": str(old_custom) if old_custom is not None else None},
                new_values={"plan_code": plan_code, "custom_price": str(custom) if custom is not None else None},
            )
        )
        return SetStorePlanResult(True, plan_code, custom)


def _check_branches(included: int, cap: int | None) -> None:
    if included < 1:
        raise ApplicationError("El plan incluye al menos 1 sucursal (la Principal)")
    if cap is not None and cap < included:
        raise ApplicationError("El tope de sucursales no puede ser menor que las incluidas")


def _features(keys: list[str]) -> list[str]:
    unknown = sorted(set(keys) - set(CATALOG_BY_KEY))
    if unknown:
        raise ApplicationError(f"Funciones desconocidas: {', '.join(unknown)}")
    return [f.key for f in CATALOG if f.key in set(keys)]


@dataclass
class CreatePlanInput:
    name: str
    actor_email: str
    reason: str
    monthly_price: Decimal | None = None
    extra_branch_price: Decimal | None = None
    branches_included: int | None = None
    branches_max: int | None = None
    description: str | None = None
    features: list[str] | None = None
    is_public: bool = False
    # Copiar funciones, precio por sucursal y descripción de otro plan (lo que no se mande).
    copy_from: str | None = None


class CreatePlanUseCase:
    """Planes nuevos (Planes v2 §3.3): el código sale del nombre y no cambia nunca."""

    def __init__(self, plan_repo: IPlanRepository):
        self._plans = plan_repo

    async def execute(self, data: CreatePlanInput) -> Plan:
        name = " ".join((data.name or "").split())
        if not 2 <= len(name) <= 60:
            raise ApplicationError("El nombre debe tener entre 2 y 60 letras")
        if len((data.reason or "").strip()) < 3:
            raise ApplicationError("Escribe el motivo")
        current = await self._plans.current()
        active = [p for p in current.values() if p.retired_at is None]
        if len(active) >= MAX_ACTIVE_PLANS:
            raise ConflictError(f"Hay {MAX_ACTIVE_PLANS} planes activos: retira uno antes de crear otro")
        if any(p.name.lower() == name.lower() for p in active):
            raise ConflictError("Ya hay un plan con ese nombre")

        source = None
        if data.copy_from:
            source = current.get(data.copy_from)
            if source is None:
                raise NotFoundError("El plan a copiar no existe")
        price = data.monthly_price if data.monthly_price is not None else (source.monthly_price if source else None)
        if price is None:
            raise ApplicationError("Falta el precio al mes")
        price = _money(price)
        if price <= 0 or price > MAX_PRICE:
            raise ApplicationError("El precio debe ser mayor a 0 y hasta 100000")
        extra = data.extra_branch_price if data.extra_branch_price is not None else (
            source.extra_branch_price if source else None
        )
        extra = _money(extra)
        if extra is not None and (extra < 0 or extra > MAX_PRICE):
            raise ApplicationError("El precio por sucursal extra debe estar entre 0 y 100000")
        features = _features(data.features if data.features is not None else (source.features if source else []))
        included = data.branches_included or (source.branches_included if source else 1)
        cap = data.branches_max if data.branches_max is not None else (
            source.branches_max if source else (DEFAULT_BRANCHES_MAX if MULTI_BRANCH in features else None)
        )
        _check_branches(included, cap)
        description = data.description if data.description is not None else (source.description if source else None)

        # Un código usado alguna vez (aunque esté retirado) no se reusa: su historia es de otro plan.
        used = await self._plans.codes()
        base = plan_code_from_name(name)
        code, n = base, 2
        while code in used:
            code, n = f"{base}_{n}", n + 1

        now = datetime.now(UTC)
        return await self._plans.add(
            Plan(
                code=code,
                name=name,
                monthly_price=price,
                extra_branch_price=extra,
                branches_included=included,
                branches_max=cap,
                is_public=data.is_public,
                description=(description or "").strip() or None,
                features=features,
                effective_from=now,
                created_by_email=data.actor_email,
                created_at=now,
            )
        )


class RetirePlanUseCase:
    """Retirar (Planes v2 §3.3): solo sin tiendas (ni archivadas) y nunca Estándar."""

    def __init__(self, plan_repo: IPlanRepository, store_rows_loader):
        self._plans = plan_repo
        self._rows = store_rows_loader

    async def execute(self, code: str, actor_email: str) -> Plan:
        current = (await self._plans.current()).get(code)
        if current is None:
            raise NotFoundError("Plan no encontrado")
        if current.retired_at is not None:
            raise ConflictError("Ese plan ya está retirado")
        if code == STANDARD:
            raise ConflictError("Estándar no se retira: es el plan con el que empieza toda tienda nueva")
        on_plan = sum(1 for r in await self._rows() if r.store.plan_code == code)
        if on_plan:
            raise ConflictError(
                f"{on_plan} {'tienda está' if on_plan == 1 else 'tiendas están'} en este plan: muévelas a otro antes"
            )
        now = datetime.now(UTC)
        return await self._plans.add(replace(current, retired_at=now, effective_from=now,
                                             created_by_email=actor_email, created_at=now, id=uuid4()))
