"""Planes y precios (PLAN de plataforma §6.6, §7).

Cambiar un precio es una fila nueva "vigente desde": lo cobrado no cambia y queda
la historia de precios. El precio vigente de una tienda es su precio especial si
tiene; si no, el de su plan (+ sucursales extra, cuando existan sucursales).

Fase 5a (plan de sucursales §14.12.3): el precio se arma en **líneas** (concepto, cantidad,
precio unitario, monto) con una sola cuenta para la pantalla del dueño, la del admin y el
monto sugerido. Cada línea se redondea a 0,01 (half up) y el total es la suma de las líneas.
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID, uuid4

STANDARD = "standard"
MULTI_BRANCH = "multi_branch"


@dataclass
class Plan:
    code: str
    name: str
    monthly_price: Decimal
    extra_branch_price: Decimal | None = None
    # Fase 5a: sucursales activas que entran en el precio base (1 = la Principal) y tope
    # de sucursales activas cuando el plan trae Multi-sucursal (None = sin tope).
    branches_included: int = 1
    branches_max: int | None = None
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


CENTS = Decimal("0.01")

LINE_PLAN = "plan"
LINE_PROMOTION = "promotion"
LINE_CUSTOM = "custom"
LINE_EXTRA_BRANCHES = "extra_branches"


@dataclass(frozen=True)
class PriceLine:
    """Una línea del cobro del mes: "Sucursales extra · 2 × Bs 25,00 = Bs 50,00"."""

    kind: str
    concept: str
    quantity: int
    unit_price: Decimal
    amount: Decimal


def money(value) -> Decimal:
    return Decimal(value).quantize(CENTS, rounding=ROUND_HALF_UP)


def extra_branches(plan: Plan | None, active_branches: int) -> int:
    """Sucursales activas por encima de las incluidas en el plan (la Principal cuenta)."""
    included = plan.branches_included if plan is not None else 1
    return max(0, active_branches - included)


def extra_branch_line(plan: Plan | None, active_branches: int) -> PriceLine | None:
    """La línea de sucursales extra, si hay y el plan les pone precio."""
    count = extra_branches(plan, active_branches)
    if count <= 0 or plan is None or not plan.extra_branch_price:
        return None
    unit = money(plan.extra_branch_price)
    return PriceLine(LINE_EXTRA_BRANCHES, "Sucursales extra", count, unit, money(unit * count))


LINE_ADDON = "addon"


@dataclass(frozen=True)
class Addon:
    """Un complemento cobrado (Fase 5d): una función con precio al mes, marcada como cobrada
    en la fila manual de la tienda."""

    key: str
    name: str
    monthly_price: Decimal


def addon_lines(plan: Plan | None, addons=()) -> list[PriceLine]:
    """Una línea por complemento. Lo que el plan ya incluye no se cobra aparte."""
    included = set(plan.features) if plan is not None else set()
    lines = []
    for addon in sorted(addons, key=lambda a: a.key):
        if addon.key in included:
            continue
        price = money(addon.monthly_price)
        lines.append(PriceLine(LINE_ADDON, f"Complemento {addon.name}", 1, price, price))
    return lines


def plan_lines(store, plan: Plan | None, active_branches: int = 1, addons=()) -> list[PriceLine]:
    """Las líneas del mes sin promoción. Vacío si no paga (exenta) o no hay precio."""
    if store.billing_exempt:
        return []
    if store.custom_price is not None:
        # Hoy el precio especial reemplaza todo (D-B13: "precio cerrado" llega con 5b).
        price = money(store.custom_price)
        return [PriceLine(LINE_CUSTOM, "Precio especial", 1, price, price)]
    if plan is None:
        return []
    base = money(plan.monthly_price)
    lines = [PriceLine(LINE_PLAN, f"Plan {plan.name}", 1, base, base)]
    extra = extra_branch_line(plan, active_branches)
    if extra is not None:
        lines.append(extra)
    lines.extend(addon_lines(plan, addons))
    return lines


def lines_total(lines: list[PriceLine]) -> Decimal | None:
    return sum((line.amount for line in lines), Decimal("0.00")) if lines else None


def effective_price(store, plan: Plan | None, extra_branches: int = 0) -> Decimal | None:
    """Lo que paga la tienda al mes. None si no paga (sin cobro) o no hay precio."""
    included = plan.branches_included if plan is not None else 1
    return lines_total(plan_lines(store, plan, active_branches=included + extra_branches))
