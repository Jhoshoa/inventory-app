"""Roles y permisos del personal de la plataforma (docs/plataforma/PLAN.md §5).

El rol es de la persona, no de una tienda. El codigo pregunta siempre por un
permiso, nunca por el rol, para poder sumar roles sin reescribir los endpoints.
"""

from enum import StrEnum


class PlatformRole(StrEnum):
    ADMIN = "admin"
    BILLING = "billing"
    SUPPORT = "support"


class PlatformPermission(StrEnum):
    STORES_READ = "platform.stores.read"
    AUDIT_READ = "platform.audit.read"
    PAYMENTS_RECORD = "platform.payments.record"
    PAYMENTS_VOID = "platform.payments.void"
    # Extender la gracia sin tope; GRACE_EXTEND_SHORT permite hasta SUPPORT_MAX_GRACE_DAYS.
    GRACE_EXTEND = "platform.grace.extend"
    GRACE_EXTEND_SHORT = "platform.grace.extend_short"
    # Datos de cobro de una tienda: estado, fechas, facturacion, exenta.
    BILLING_MANAGE = "platform.billing.manage"
    FEATURES_MANAGE = "platform.features.manage"
    STORES_BLOCK = "platform.stores.block"
    PLANS_MANAGE = "platform.plans.manage"
    TEAM_MANAGE = "platform.team.manage"
    # Fase 5c: crear un negocio para una cuenta (solo el rol admin).
    STORES_CREATE = "platform.stores.create"
    # Fase B2: exportar y ejecutar o rechazar el borrado de una cuenta (solo el rol admin).
    ACCOUNTS_DELETE = "platform.accounts.delete"


SUPPORT_MAX_GRACE_DAYS = 7

_P = PlatformPermission
_READ = {_P.STORES_READ, _P.AUDIT_READ, _P.GRACE_EXTEND_SHORT}
_BILLING = _READ | {_P.PAYMENTS_RECORD, _P.PAYMENTS_VOID, _P.GRACE_EXTEND, _P.BILLING_MANAGE}

ROLE_PERMISSIONS: dict[PlatformRole, frozenset[PlatformPermission]] = {
    PlatformRole.ADMIN: frozenset(PlatformPermission),
    PlatformRole.BILLING: frozenset(_BILLING),
    PlatformRole.SUPPORT: frozenset(_READ),
}


def parse_platform_role(value: str | None) -> PlatformRole | None:
    """Rol valido o None (un valor desconocido no da ningun permiso)."""
    if not value:
        return None
    try:
        return PlatformRole(value)
    except ValueError:
        return None


def permissions_for(role: str | None) -> frozenset[PlatformPermission]:
    parsed = parse_platform_role(role)
    return ROLE_PERMISSIONS[parsed] if parsed else frozenset()
