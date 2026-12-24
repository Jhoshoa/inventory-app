"""Roles y permisos dentro de un negocio (plan de sucursales §3.7 y §5).

El código pregunta por un **permiso**, nunca por el rol: un rol nuevo (p. ej. Encargado
en la Fase 3, o Bodeguero más adelante) es una fila de esta tabla, no `if` repartidos.

Fase 1c: solo cambia *cómo* se pregunta. Dueño y Cajero pueden exactamente lo mismo que
antes (un test compara cada ruta con la foto de antes). El Encargado existe en la tabla
pero nadie puede tenerlo hasta la Fase 3 (la API no deja asignarlo); sus permisos serán
por sucursal (`membership_branches`).

Permisos extra del cajero: el dueño puede darle al Cajero algunos permisos limitados en
Configuración → Personas (`stores.cashier_permissions`). Hoy uno: anular sus propias
ventas del día de caja abierto (`sales.void_own`). Apagados por defecto.
"""

from collections.abc import Iterable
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
    # Anular solo sus propias ventas y solo mientras el día de caja sigue abierto (el
    # cierre entregado no cambia). El Cajero lo tiene si el dueño se lo da.
    SALES_VOID_OWN = "sales.void_own"
    CATALOG_EDIT = "catalog.edit"
    # Ver el costo de los productos (catálogo, sincronización).
    CATALOG_VIEW_COST = "catalog.view_cost"
    STOCK_ADJUST = "stock.adjust"
    # Fase 4 (transferencias entre sucursales, §6.6): crear, editar, enviar y cancelar
    # desde la sucursal origen; recibir en la destino. La API revisa también la sucursal.
    TRANSFERS_SEND = "transfers.send"
    TRANSFERS_RECEIVE = "transfers.receive"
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
        {
            _P.CASH_OPEN_CLOSE,
            _P.CASH_MOVEMENTS,
            _P.SALES_VOID,
            _P.STOCK_ADJUST,
            _P.REPORTS_VIEW,
            _P.TRANSFERS_SEND,
            _P.TRANSFERS_RECEIVE,
        }
    ),
    StoreRole.CASHIER: frozenset(),
}


# Lo que el dueño puede darle al Cajero (y nada más: nunca caja, catálogo ni personas).
# Fase 4: recibir transferencias en su sucursal (D-B3).
CASHIER_GRANTABLE: frozenset[StorePermission] = frozenset({_P.SALES_VOID_OWN, _P.TRANSFERS_RECEIVE})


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


def clean_cashier_permissions(values: Iterable[str] | None) -> list[str]:
    """Solo los permisos que se le pueden dar al Cajero, sin repetir y en orden (lo que
    se guarda en la tienda). Un valor desconocido se ignora."""
    allowed = {permission.value for permission in CASHIER_GRANTABLE}
    return sorted({value for value in values or () if value in allowed})


def can_with_grants(role: str | None, permission: StorePermission, cashier_permissions: Iterable[str] | None) -> bool:
    """Lo del rol, más lo que el dueño le dio al Cajero en su negocio."""
    if role_can(role, permission):
        return True
    return (
        parse_store_role(role) == StoreRole.CASHIER
        and permission in CASHIER_GRANTABLE
        and permission.value in set(cashier_permissions or ())
    )
