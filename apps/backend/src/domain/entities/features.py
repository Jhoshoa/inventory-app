"""Funciones por tienda (PLAN de plataforma §6.7 y §8; plan de sucursales §4).

Una tienda tiene una función si su interruptor global (si tiene uno) está encendido y
(su plan la incluye o tiene una fila manual prendida y vigente). La fila manual
gana sobre el plan: sirve para regalar o quitar algo a una tienda puntual. Una fila
vencida no cuenta: la tienda vuelve a lo de su plan sin que nadie haga nada.
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID, uuid4

MANUAL = "manual"
PLAN = "plan"


@dataclass(frozen=True)
class FeatureDef:
    key: str
    name: str
    description: str
    # Unidad del límite ("sucursales") o None si la función no tiene límite.
    limit_label: str | None = None
    # Variable de entorno que la enciende para todo el despliegue (Dokploy), para una
    # función nueva mientras se lanza. None = sin interruptor: la decide el plan o la fila
    # manual. Las de Multi-sucursal no tienen desde la Fase 6b (MULTI_BRANCH_RELEASED se
    # borró: estaba encendido en producción desde la 1b).
    global_setting: str | None = None


CATALOG: tuple[FeatureDef, ...] = (
    FeatureDef(
        "multi_branch",
        "Multi-sucursal",
        "Más de una sucursal con su propio stock y caja.",
        limit_label="sucursales",
    ),
    FeatureDef("transfers", "Transferencias", "Mover stock entre sucursales."),
    FeatureDef("branch_manager_role", "Rol encargado", "Una persona a cargo de una sucursal, sin ver las demás."),
    FeatureDef("consolidated_reports", "Reportes consolidados", "Reportes de todas las sucursales juntas."),
)
CATALOG_BY_KEY: dict[str, FeatureDef] = {f.key: f for f in CATALOG}
MAX_LIMIT = 50


@dataclass
class StoreFeature:
    """Fila manual (o, más adelante, escrita por el cobro: source="plan")."""

    store_id: UUID
    feature: str
    enabled: bool
    limit_value: int | None = None
    source: str = MANUAL
    granted_by: UUID | None = None
    granted_by_email: str | None = None
    granted_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    expires_at: datetime | None = None
    note: str | None = None
    id: UUID = field(default_factory=uuid4)
    # Fase 5d: se cobra como complemento (solo si la función tiene precio y el plan no la trae).
    charged: bool = False

    def in_effect(self, now: datetime) -> bool:
        return self.expires_at is None or self.expires_at > now


@dataclass
class FeatureState:
    feature: FeatureDef
    in_plan: bool
    # Le corresponde (por plan o fila manual), sin mirar el global.
    entitled: bool
    # Origen de lo que manda: "plan", "manual" o None (no la tiene).
    origin: str | None
    global_on: bool
    limit: int | None = None
    expires_at: datetime | None = None
    manual: StoreFeature | None = None
    # Fila manual que ya venció: no cuenta, pero se muestra ("prueba vencida el…").
    expired: StoreFeature | None = None

    @property
    def active(self) -> bool:
        """Lo que de verdad funciona en la tienda."""
        return self.entitled and self.global_on


def resolve_feature(
    feature: FeatureDef,
    plan_features: set[str] | frozenset[str],
    row: StoreFeature | None,
    global_on: bool,
    now: datetime,
    plan_limit: int | None = None,
) -> FeatureState:
    """`plan_limit`: el tope que trae el plan (Fase 5a, `plans.branches_max`) para una
    función con límite; una fila manual vigente lo reemplaza."""
    in_plan = feature.key in plan_features
    if row is not None and row.in_effect(now):
        return FeatureState(
            feature=feature,
            in_plan=in_plan,
            entitled=row.enabled,
            origin=MANUAL,
            global_on=global_on,
            limit=row.limit_value if row.enabled else None,
            expires_at=row.expires_at,
            manual=row,
        )
    return FeatureState(
        feature=feature,
        in_plan=in_plan,
        entitled=in_plan,
        origin=PLAN if in_plan else None,
        global_on=global_on,
        limit=plan_limit if in_plan and feature.limit_label else None,
        expired=row,
    )


def resolve_features(
    plan_features: set[str] | frozenset[str],
    rows: list[StoreFeature],
    globals_on: dict[str, bool],
    now: datetime | None = None,
    plan_limits: dict[str, int | None] | None = None,
) -> list[FeatureState]:
    now = now or datetime.now(UTC)
    by_key = {r.feature: r for r in rows}
    return [
        resolve_feature(
            f, plan_features, by_key.get(f.key), globals_on.get(f.key, False), now, (plan_limits or {}).get(f.key)
        )
        for f in CATALOG
    ]


def plan_limits(plan) -> dict[str, int | None]:
    """Los topes que trae un plan, por función (hoy solo sucursales)."""
    return {"multi_branch": plan.branches_max} if plan is not None else {}


def charged_addons(rows, prices: dict, now: datetime) -> tuple:
    """Los complementos que paga una tienda (Fase 5d): filas manuales encendidas, vigentes y
    marcadas como cobradas, de funciones con precio. Una prueba (sin marcar) no se cobra."""
    from src.domain.entities.plan import Addon

    out = []
    for row in rows:
        price = prices.get(row.feature)
        feature = CATALOG_BY_KEY.get(row.feature)
        if row.charged and row.enabled and row.in_effect(now) and price is not None and feature is not None:
            out.append(Addon(row.feature, feature.name, price))
    return tuple(out)
