"""Nivel de acceso de una tienda segun su suscripcion: la unica regla.

Antes la decision estaba repetida (login, refresh, Google, cada peticion,
catalogo publico) y no era igual en todos lados: entre el vencimiento de la
prueba y el trabajo diario de las 8:00 UTC el login fallaba pero las peticiones
pasaban. Ahora todos preguntan aqui, y el calculo usa la hora actual: no depende
de que el trabajo diario haya corrido.

Ver docs/suscripcion/PLAN.md §4.
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import TYPE_CHECKING

from src.config.settings import settings

if TYPE_CHECKING:
    from src.domain.entities.store import Store


class AccessLevel(StrEnum):
    FULL = "full"
    READ_ONLY = "read_only"
    ARCHIVED = "archived"
    BLOCKED = "blocked"


class AccessReason(StrEnum):
    OK = "ok"
    BLOCKED = "blocked"
    ARCHIVED = "archived"
    SUSPENDED = "suspended"
    SUBSCRIPTION_EXPIRED = "subscription_expired"
    TRIAL_EXPIRED = "trial_expired"
    GRACE_EXPIRED = "grace_expired"
    # Fase B2: la única dueña pidió borrar su cuenta (30 días para cancelar).
    DELETION_REQUESTED = "deletion_requested"
    DELETED = "deleted"


@dataclass(frozen=True)
class StoreAccess:
    level: AccessLevel
    reason: AccessReason
    # Desde cuando la tienda no tiene acceso completo (corte de las ventas sin
    # conexion). None si tiene acceso completo o si no hay fecha registrada.
    since: datetime | None = field(default=None, compare=False)

    @property
    def is_full(self) -> bool:
        return self.level is AccessLevel.FULL


_FULL = StoreAccess(AccessLevel.FULL, AccessReason.OK)


def _aware(value: datetime) -> datetime:
    # Algunas filas viejas guardan fechas sin zona: se leen como UTC.
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def evaluate_store_access(store: "Store", now: datetime | None = None) -> StoreAccess:
    """Devuelve el nivel de acceso de la tienda en este momento.

    El orden importa: lo que decide el administrador (bloqueo, archivo,
    suspension) manda sobre lo que se deduce de las fechas.
    """
    now = now or datetime.now(UTC)

    if getattr(store, "deleted_at", None) is not None:
        return StoreAccess(AccessLevel.BLOCKED, AccessReason.DELETED)
    if store.access_status == "blocked":
        return StoreAccess(AccessLevel.BLOCKED, AccessReason.BLOCKED)
    recorded = _first(store.read_only_since, store.suspended_at, store.archived_at)
    if store.access_status == "archived" or store.archived_at is not None:
        return StoreAccess(AccessLevel.ARCHIVED, AccessReason.ARCHIVED, recorded)
    deletion = getattr(store, "deletion_requested_at", None)
    if deletion is not None:
        # Antes que "exenta": pedir el borrado frena la tienda aunque no pague.
        return StoreAccess(AccessLevel.READ_ONLY, AccessReason.DELETION_REQUESTED, _aware(deletion))
    if getattr(store, "billing_exempt", False):
        # Exenta: el cobro nunca la limita (solo el bloqueo o el archivo).
        return _FULL
    if store.access_status != "active" or not store.is_active:
        return StoreAccess(AccessLevel.READ_ONLY, AccessReason.SUSPENDED, recorded)
    if store.subscription_status == "expired":
        return StoreAccess(AccessLevel.READ_ONLY, AccessReason.SUBSCRIPTION_EXPIRED, recorded)
    if (
        store.subscription_status == "trial"
        and store.trial_expires_at is not None
        and now >= _aware(store.trial_expires_at)
    ):
        return StoreAccess(AccessLevel.READ_ONLY, AccessReason.TRIAL_EXPIRED, _aware(store.trial_expires_at))
    if store.subscription_status == "past_due":
        deadline = grace_deadline(store)
        if deadline is not None and now >= deadline:
            return StoreAccess(AccessLevel.READ_ONLY, AccessReason.GRACE_EXPIRED, deadline)
    return _FULL


def enters_read_only(access: StoreAccess) -> bool:
    """¿Entra en consulta (o archivada) en vez de quedar afuera?

    Con el interruptor `READ_ONLY_MODE_ENABLED` apagado, una tienda sin acceso completo no
    entra. El pedido de borrado (B2) entra siempre: si no, quien lo pidió no podría abrir la
    app para cancelarlo.
    """
    if access.level not in (AccessLevel.READ_ONLY, AccessLevel.ARCHIVED):
        return False
    return settings.READ_ONLY_MODE_ENABLED or access.reason is AccessReason.DELETION_REQUESTED


def grace_deadline(store: "Store") -> datetime | None:
    """Fin de la gracia: el guardado (incluye extensiones del admin) o, en tiendas
    que entraron en mora antes de existir la columna, inicio + GRACE_PERIOD_DAYS."""
    if store.grace_ends_at is not None:
        return _aware(store.grace_ends_at)
    if store.grace_period_started_at is not None:
        return _aware(store.grace_period_started_at) + timedelta(days=settings.GRACE_PERIOD_DAYS)
    return None


def _first(*values: datetime | None) -> datetime | None:
    for value in values:
        if value is not None:
            return _aware(value)
    return None


_DENIED_MESSAGES = {
    AccessReason.BLOCKED: "Tu cuenta ha sido suspendida. Contacta a soporte.",
    AccessReason.ARCHIVED: "Tu cuenta ha sido suspendida. Contacta a soporte.",
    AccessReason.SUSPENDED: "Tu cuenta ha sido suspendida. Contacta a soporte.",
    AccessReason.SUBSCRIPTION_EXPIRED: "Tu suscripción ha expirado. Contacta a soporte para reactivar.",
    AccessReason.TRIAL_EXPIRED: (
        "Tu periodo de prueba ha expirado. Adquiere un plan para continuar usando la aplicación."
    ),
    AccessReason.DELETED: "Esta tienda fue borrada a pedido de su dueña o dueño.",
    AccessReason.DELETION_REQUESTED: (
        "Pediste borrar tu cuenta: la tienda está en solo lectura. Puedes cancelar el pedido en Mi perfil."
    ),
    AccessReason.GRACE_EXPIRED: (
        "Tu suscripción ha sido suspendida por falta de pago. Contacta a soporte para reactivar."
    ),
}


def access_denied_message(access: StoreAccess) -> str:
    return _DENIED_MESSAGES.get(access.reason, _DENIED_MESSAGES[AccessReason.SUSPENDED])


# Ventas sin conexion de una tienda en consulta (PLAN.md §7).
CLOCK_TOLERANCE = timedelta(minutes=15)
BACKDATE_WINDOW = timedelta(days=7)


@dataclass(frozen=True)
class OfflineCutoff:
    """Decide si un cambio sin conexion entra normal o queda en espera.

    Entra normal lo hecho antes del corte (con tolerancia de reloj), y solo
    durante los 7 dias siguientes al corte: la fecha la pone el celular, asi
    nadie puede "fechar atras" ventas para seguir vendiendo.
    Sin corte conocido nada entra normal (las ventas quedan en espera, a salvo).
    """

    since: datetime | None
    now: datetime

    def accepts(self, client_created_at: datetime) -> bool:
        if self.since is None:
            return False
        since = _aware(self.since)
        if _aware(self.now) > since + BACKDATE_WINDOW:
            return False
        return _aware(client_created_at) <= since + CLOCK_TOLERANCE
