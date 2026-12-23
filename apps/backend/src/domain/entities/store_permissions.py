"""Roles y permisos dentro de un negocio (plan de sucursales §3.7 y §5).

El código pregunta por un **permiso**, nunca por el rol: un rol nuevo (p. ej. Encargado
en la Fase 3, o Bodeguero más adelante) es una fila de esta tabla, no `if` repartidos.

Fase 1c: solo cambia *cómo* se pregunta. Dueño y Cajero pueden exactamente lo mismo que
antes (un test compara cada ruta con la foto de antes). El Encargado existe en la tabla
pero nadie puede tenerlo hasta la Fase 3 (la API no deja asignarlo); sus permisos serán
por sucursal (`membership_branches`).
"""

from enum import StrEnum


class StoreRole(StrEnum):
    OWNER = "owner"
    MANAGER = "manager"
    CASHIER = "cashier"


class StorePermission(StrEnum):
    # Lo que puede toda persona del negocio (ver productos, vender) no lleva permiso:
    # alcanza con ser miembro activo (`require_active_user`).
    CASH_OPEN_CLOSE = "cash.open_close"
    CASH_MOVEMENTS = "cash.movements"
    SALES_VOID = "sales.void"
    CATALOG_EDIT = "catalog.edit"
    # Ver el costo de los productos (catálogo, sincronización).
    CATALOG_VIEW_COST = "catalog.view_cost"
    STOCK_ADJUST = "stock.adjust"
    REPORTS_VIEW = "reports.view"
    PEOPLE_MANAGE = "people.manage"
    # Datos del negocio, catálogo público, cobro en QR, tipo de cambio (y sucursales, Fase 3).
    STORE_MANAGE = "store.manage"
    BILLING_MANAGE = "billing.manage"


_P = StorePermission

ROLE_PERMISSIONS: dict[StoreRole, frozenset[StorePermission]] = {
    StoreRole.OWNER: frozenset(StorePermission),
    # Fase 3 (con la función): en sus sucursales.
    StoreRole.MANAGER: frozenset(
        {_P.CASH_OPEN_CLOSE, _P.CASH_MOVEMENTS, _P.SALES_VOID, _P.STOCK_ADJUST, _P.REPORTS_VIEW}
    ),
    StoreRole.CASHIER: frozenset(),
}


def parse_store_role(value: str | None) -> StoreRole | None:
    """Rol válido o None (un valor desconocido no da ningún permiso)."""
    if not value:
        return None
    try:
        return StoreRole(value)
    except ValueError:
        return None


def role_can(role: str | None, permission: StorePermission) -> bool:
    parsed = parse_store_role(role)
    return parsed is not None and permission in ROLE_PERMISSIONS[parsed]
