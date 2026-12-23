"""Planes y precios (PLAN de plataforma §6.6, §7).

Cambiar un precio es una fila nueva "vigente desde": lo cobrado no cambia y queda
la historia de precios. El precio vigente de una tienda es su precio especial si
tiene; si no, el de su plan (+ sucursales extra, cuando existan sucursales).
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID, uuid4

STANDARD = "standard"
MULTI_BRANCH = "multi_branch"


@dataclass
class Plan:
    code: str
    name: str
    monthly_price: Decimal
    extra_branch_price: Decimal | None = None
    currency: str = "BOB"
    is_public: bool = True
    description: str | None = None
    # Claves de funciones incluidas (ver features.CATALOG).
    features: list[str] = field(default_factory=list)
    effective_from: datetime = field(default_factory=lambda: datetime.now(UTC))
    created_by_email: str | None = None
    # Retirado: no se puede elegir para una tienda (Planes v2 §3.3). La historia queda.
    retired_at: datetime | None = None
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))


def plan_code_from_name(name: str) -> str:
    """"Pro 2027 ñandú" → "pro_2027_nandu": minúsculas, sin acentos, con "_". Nunca cambia."""
    import re
    import unicodedata

    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    code = re.sub(r"[^a-z0-9]+", "_", ascii_name.lower()).strip("_")[:32].strip("_")
    if not code or not code[0].isalpha():
        code = f"plan_{code}".strip("_")
    return code


def effective_price(store, plan: Plan | None, extra_branches: int = 0) -> Decimal | None:
    """Lo que paga la tienda al mes. None si no paga (sin cobro) o no hay precio."""
    if store.billing_exempt:
        return None
    if store.custom_price is not None:
        return Decimal(store.custom_price).quantize(Decimal("0.01"))
    if plan is None:
        return None
    price = Decimal(plan.monthly_price)
    if extra_branches > 0 and plan.extra_branch_price:
        price += Decimal(plan.extra_branch_price) * extra_branches
    return price.quantize(Decimal("0.01"))
