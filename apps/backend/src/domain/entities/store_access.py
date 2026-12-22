"""Nivel de acceso de una tienda segun su suscripcion: la unica regla.

Antes la decision estaba repetida (login, refresh, Google, cada peticion,
catalogo publico) y no era igual en todos lados: entre el vencimiento de la
prueba y el trabajo diario de las 8:00 UTC el login fallaba pero las peticiones
pasaban. Ahora todos preguntan aqui, y el calculo usa la hora actual: no depende
de que el trabajo diario haya corrido.

Ver docs/suscripcion/PLAN.md §4.
"""

from dataclasses import dataclass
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


@dataclass(frozen=True)
class StoreAccess:
    level: AccessLevel
    reason: AccessReason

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

    if store.access_status == "blocked":
        return StoreAccess(AccessLevel.BLOCKED, AccessReason.BLOCKED)
    if store.access_status == "archived" or store.archived_at is not None:
        return StoreAccess(AccessLevel.ARCHIVED, AccessReason.ARCHIVED)
    if store.access_status != "active" or not store.is_active:
        return StoreAccess(AccessLevel.READ_ONLY, AccessReason.SUSPENDED)
    if store.subscription_status == "expired":
        return StoreAccess(AccessLevel.READ_ONLY, AccessReason.SUBSCRIPTION_EXPIRED)
    if (
        store.subscription_status == "trial"
        and store.trial_expires_at is not None
        and now >= _aware(store.trial_expires_at)
    ):
        return StoreAccess(AccessLevel.READ_ONLY, AccessReason.TRIAL_EXPIRED)
    if (
        store.subscription_status == "past_due"
        and store.grace_period_started_at is not None
        and now >= _aware(store.grace_period_started_at) + timedelta(days=settings.GRACE_PERIOD_DAYS)
    ):
        return StoreAccess(AccessLevel.READ_ONLY, AccessReason.GRACE_EXPIRED)
    return _FULL


_DENIED_MESSAGES = {
    AccessReason.BLOCKED: "Tu cuenta ha sido suspendida. Contacta a soporte.",
    AccessReason.ARCHIVED: "Tu cuenta ha sido suspendida. Contacta a soporte.",
    AccessReason.SUSPENDED: "Tu cuenta ha sido suspendida. Contacta a soporte.",
    AccessReason.SUBSCRIPTION_EXPIRED: "Tu suscripcion ha expirado. Contacta a soporte para reactivar.",
    AccessReason.TRIAL_EXPIRED: (
        "Tu periodo de prueba ha expirado. Adquiere un plan para continuar usando la aplicacion."
    ),
    AccessReason.GRACE_EXPIRED: (
        "Tu suscripcion ha sido suspendida por falta de pago. Contacta a soporte para reactivar."
    ),
}


def access_denied_message(access: StoreAccess) -> str:
    return _DENIED_MESSAGES.get(access.reason, _DENIED_MESSAGES[AccessReason.SUSPENDED])
