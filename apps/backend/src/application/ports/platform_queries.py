"""Lecturas de Plataforma que cruzan tiendas (PLAN.md §6, §9.4).

Solo datos de cobro y conteos: nunca productos, ventas, clientes ni caja de las
tiendas.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from src.domain.entities.billing_payment import BillingPayment
from src.domain.entities.store import Store


@dataclass
class StoreOwner:
    full_name: str | None
    email: str


@dataclass
class PlatformStoreRow:
    store: Store
    created_at: datetime | None
    owners: list[StoreOwner] = field(default_factory=list)
    last_payment: BillingPayment | None = None
    open_request_at: datetime | None = None
    last_sale_at: datetime | None = None
    users: int = 0
    # Fase 5a: sucursales activas (la Principal cuenta); el precio suma las extras.
    active_branches: int = 1
    # Fase 5d: complementos cobrados (Addon), para el precio en líneas.
    addons: tuple = ()


@dataclass
class StoreHealth:
    products: int
    sales_30d: int
    users: int
    last_sale_at: datetime | None


@dataclass
class StorePerson:
    full_name: str | None
    email: str
    role: str
    is_active: bool
    last_login_at: datetime | None
    created_at: datetime | None


@dataclass
class StoreInvitation:
    email: str
    role: str
    sent_at: datetime | None
    expires_at: datetime


@dataclass
class PaymentTotals:
    count: int
    amount: Decimal


@dataclass
class PaymentSummary:
    confirmed_count: int
    total_amount: Decimal
    voided_count: int


@dataclass
class PaymentListRow:
    payment: BillingPayment
    store_name: str


class IPlatformQueries(ABC):
    @abstractmethod
    async def store_rows(self, store_id: UUID | None = None) -> list[PlatformStoreRow]:
        """Todas las tiendas (o una) con duenos, ultimo pago y actividad."""

    @abstractmethod
    async def store_health(self, store_id: UUID) -> StoreHealth: ...

    @abstractmethod
    async def store_people(self, store_id: UUID) -> tuple[list[StorePerson], list[StoreInvitation]]:
        """Quiénes usan la tienda y con qué rol, más las invitaciones pendientes (solo ver)."""

    @abstractmethod
    async def held_sales(self, store_id: UUID) -> int:
        """Ventas sin conexion en espera, que se aplican al registrar el pago."""

    @abstractmethod
    async def payments_between(self, start: datetime, end: datetime) -> PaymentTotals: ...

    @abstractmethod
    async def payment_summary(self, start: datetime, end: datetime) -> PaymentSummary:
        """Totales del periodo en SQL: exactos aunque la lista se corte."""

    @abstractmethod
    async def store_names(self, ids: set[UUID]) -> dict[UUID, str]: ...

    @abstractmethod
    async def payment_list(self, start: datetime, end: datetime, limit: int = 2000) -> list[PaymentListRow]:
        """Pagos de todas las tiendas en el periodo (también anulados), el más reciente primero."""
