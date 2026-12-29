"""Permisos del negocio (store_permissions.py, plan de sucursales §5).

La Fase 1c cambió `require_owner` por permisos **sin cambiar quién puede qué**: este mapa
es la foto de las 50 rutas que antes eran solo del dueño, cada una con su permiso. Una ruta
nueva con permiso, o un permiso que cambia, tiene que actualizar este mapa a propósito.
"""

import pytest

from src.application.use_cases.auth.get_current_user_context import CurrentUserContext
from src.domain.entities.store_permissions import (
    ROLE_PERMISSIONS,
    StorePermission,
    StoreRole,
    parse_store_role,
    role_can,
)
from src.main import app

ROUTE_PERMISSIONS = {
    # Fase 4a: transferencias entre sucursales (enviar desde el origen, recibir en el destino).
    "GET /api/v1/stock-transfers/destinations": "transfers.send",
    "POST /api/v1/stock-loads": "stock.adjust",
    "POST /api/v1/stock-transfers": "transfers.send",
    "PUT /api/v1/stock-transfers/{transfer_id}": "transfers.send",
    "POST /api/v1/stock-transfers/{transfer_id}/send": "transfers.send",
    "POST /api/v1/stock-transfers/{transfer_id}/cancel": "transfers.send",
    "POST /api/v1/stock-transfers/{transfer_id}/receive": "transfers.receive",
    "DELETE /api/v1/products/{product_id}": "catalog.edit",
    "DELETE /api/v1/products/{product_id}/photo": "catalog.edit",
    "DELETE /api/v1/store-locations/{location_id}": "stock.adjust",
    "DELETE /api/v1/store/payment-qr": "store.manage",
    "DELETE /api/v1/store/storefront-banner": "store.manage",
    "DELETE /api/v1/store/storefront-logo": "store.manage",
    "GET /api/v1/billing/history": "billing.manage",
    "GET /api/v1/billing/requests": "billing.manage",
    "GET /api/v1/billing/feature-options": "billing.manage",
    "GET /api/v1/billing/my-stores": "billing.manage",
    "POST /api/v1/billing/requests": "billing.manage",
    "GET /api/v1/billing/status": "billing.manage",
    "GET /api/v1/cash-movements": "cash.movements",
    "GET /api/v1/exports/cash-movements.csv": "reports.view",
    "GET /api/v1/exports/products.csv": "reports.view",
    "GET /api/v1/exports/sales.csv": "reports.view",
    "GET /api/v1/exports/stock-movements.csv": "reports.view",
    "GET /api/v1/product-categories": "catalog.edit",
    "GET /api/v1/products/import": "catalog.edit",
    "GET /api/v1/products/import/{job_id}": "catalog.edit",
    "GET /api/v1/store-day/current/close-report": "cash.open_close",
    "GET /api/v1/store-day/current/closing-preview": "cash.open_close",
    "GET /api/v1/store-day/reports": "reports.view",
    "GET /api/v1/store-day/reports/{business_day_id}": "reports.view",
    "GET /api/v1/user-invitations": "people.manage",
    "GET /api/v1/users": "people.manage",
    "PATCH /api/v1/product-categories/{category_id}": "catalog.edit",
    "PATCH /api/v1/products/{product_id}": "catalog.edit",
    "PATCH /api/v1/products/{product_id}/stock": "stock.adjust",
    "PATCH /api/v1/store": "store.manage",
    "GET /api/v1/store/locale": "store.manage",
    "PATCH /api/v1/store/locale": "store.manage",
    # Fase 3b: sucursales (solo el dueño; crear y activar piden además la función).
    "PATCH /api/v1/branches/{branch_id}": "store.manage",
    "POST /api/v1/branches": "store.manage",
    "POST /api/v1/branches/{branch_id}/activate": "store.manage",
    "POST /api/v1/branches/{branch_id}/deactivate": "store.manage",
    "PATCH /api/v1/store-locations/{location_id}": "stock.adjust",
    "PATCH /api/v1/users/{user_id}/role": "people.manage",
    "PATCH /api/v1/users/{user_id}/status": "people.manage",
    "PUT /api/v1/users/{user_id}/branches": "people.manage",
    "GET /api/v1/branches/stock/{product_id}": "store.manage",
    "POST /api/v1/billing/checkout": "billing.manage",
    "POST /api/v1/cash-movements": "cash.movements",
    "POST /api/v1/cash-movements/{movement_id}/void": "cash.movements",
    "POST /api/v1/exchange-rates": "store.manage",
    "POST /api/v1/product-categories": "catalog.edit",
    "POST /api/v1/product-categories/{category_id}/deactivate": "catalog.edit",
    "POST /api/v1/products": "catalog.edit",
    "GET /api/v1/products/next-sku": "catalog.edit",
    "POST /api/v1/products/import": "catalog.edit",
    "POST /api/v1/products/{product_id}/photo": "catalog.edit",
    "POST /api/v1/sales/{sale_id}/void": "sales.void",
    "POST /api/v1/store-day/close": "cash.open_close",
    "POST /api/v1/store-day/open": "cash.open_close",
    "POST /api/v1/store-day/reopen": "cash.open_close",
    "POST /api/v1/store-locations": "stock.adjust",
    "POST /api/v1/store/payment-qr": "store.manage",
    "POST /api/v1/store/storefront-banner": "store.manage",
    "POST /api/v1/store/storefront-logo": "store.manage",
    "POST /api/v1/user-invitations": "people.manage",
    "POST /api/v1/user-invitations/{invitation_id}/resend": "people.manage",
    "POST /api/v1/user-invitations/{invitation_id}/revoke": "people.manage",
    "PUT /api/v1/products/{product_id}/locations": "stock.adjust",
}


def _permissions(dependant) -> set[str]:
    found = set()
    for sub in dependant.dependencies:
        permission = getattr(sub.call, "permission", None)
        if permission is not None:
            found.add(permission.value)
        found |= _permissions(sub)
    return found


def _routes_with_permission() -> dict[str, str]:
    routes = {}
    for route in app.routes:
        if not hasattr(route, "dependant"):
            continue
        found = _permissions(route.dependant)
        if not found:
            continue
        assert len(found) == 1, (route.path, found)
        [permission] = found
        for method in sorted(route.methods - {"HEAD", "OPTIONS"}):
            routes[f"{method} {route.path}"] = permission
    return routes


def test_each_route_asks_for_the_same_permission_as_before():
    assert _routes_with_permission() == ROUTE_PERMISSIONS


def test_owner_can_everything_and_cashier_nothing_extra():
    assert ROLE_PERMISSIONS[StoreRole.OWNER] == frozenset(StorePermission)
    # Lo de siempre: el cajero vende y ve productos (sin permiso), nada de estas rutas.
    assert ROLE_PERMISSIONS[StoreRole.CASHIER] == frozenset()
    for permission in set(ROUTE_PERMISSIONS.values()):
        assert role_can("owner", StorePermission(permission))
        assert not role_can("cashier", StorePermission(permission))


def test_manager_is_defined_but_never_sees_people_catalog_or_billing():
    manager = ROLE_PERMISSIONS[StoreRole.MANAGER]
    assert StorePermission.SALES_VOID in manager
    for denied in (
        StorePermission.PEOPLE_MANAGE,
        StorePermission.CATALOG_EDIT,
        StorePermission.CATALOG_VIEW_COST,
        StorePermission.STORE_MANAGE,
        StorePermission.BILLING_MANAGE,
    ):
        assert denied not in manager
    # Fase 4a: el Encargado envía y recibe en sus sucursales.
    assert {StorePermission.TRANSFERS_SEND, StorePermission.TRANSFERS_RECEIVE} <= manager


@pytest.mark.parametrize("value", [None, "", "admin", "OWNER", "dueño"])
def test_unknown_roles_get_no_permission(value):
    assert parse_store_role(value) is None
    assert not role_can(value, StorePermission.SALES_VOID)


def test_context_asks_by_permission():
    def ctx(role):
        return CurrentUserContext(id=None, email="a@b.c", store_id=None, full_name=None, role=role, is_active=True)

    assert ctx("owner").can(StorePermission.CATALOG_VIEW_COST)
    assert not ctx("cashier").can(StorePermission.CATALOG_VIEW_COST)


# --- Permisos extra del Cajero (los da el dueño) --------------------------------------------


def test_only_limited_permissions_can_be_given_to_the_cashier():
    from src.domain.entities.store_permissions import CASHIER_GRANTABLE, clean_cashier_permissions

    assert CASHIER_GRANTABLE == frozenset({StorePermission.SALES_VOID_OWN, StorePermission.TRANSFERS_RECEIVE})
    assert clean_cashier_permissions(["sales.void_own", "sales.void", "people.manage", "sales.void_own"]) == [
        "sales.void_own"
    ]
    assert clean_cashier_permissions(None) == []


def test_grants_apply_only_to_the_cashier_and_only_to_what_is_grantable():
    from src.domain.entities.store_permissions import can_with_grants

    granted = ["sales.void_own"]
    assert can_with_grants("cashier", StorePermission.SALES_VOID_OWN, granted)
    assert not can_with_grants("cashier", StorePermission.SALES_VOID_OWN, [])
    # Nunca más que lo limitado, aunque la lista guardada traiga otra cosa.
    assert not can_with_grants("cashier", StorePermission.SALES_VOID, ["sales.void"])
    assert not can_with_grants("cashier", StorePermission.PEOPLE_MANAGE, ["people.manage"])
    assert not can_with_grants(None, StorePermission.SALES_VOID_OWN, granted)
    assert can_with_grants("owner", StorePermission.SALES_VOID, [])
