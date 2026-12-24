"""Sucursal: un local del negocio con su stock, su caja y sus ventas (plan §3, §6.4)."""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID, uuid4

NAME_MAX = 100
ADDRESS_MAX = 255
PHONE_MAX = 20


@dataclass
class Branch:
    store_id: UUID
    name: str
    is_primary: bool = False
    is_active: bool = True
    address: str | None = None
    phone: str | None = None
    kind: str = "store"
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))


@dataclass
class BranchToday:
    """Cómo va la sucursal hoy (lista de Configuración → Sucursales)."""

    day_open: bool = False
    sales_total: str = "0"
    sales_count: int = 0
    people: int = 0
