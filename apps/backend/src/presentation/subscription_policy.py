"""Que puede hacer una tienda en modo consulta o archivada (PLAN.md §6).

Bloqueo por defecto: en modo consulta toda escritura (POST, PUT, PATCH, DELETE)
de una ruta autenticada responde 402, salvo que la ruta se marque a proposito.
Asi una ruta nueva queda protegida aunque nadie se acuerde. Una tienda archivada
solo usa las rutas marcadas `allow_in_archived`.

Se aplica en `get_current_user_context`, por donde pasan todas las rutas
autenticadas (tests/integration/test_routes_require_store_access.py lo verifica).
"""

from collections.abc import Callable
from typing import TypeVar

from fastapi import Request

from src.application.exceptions import SubscriptionAccessError
from src.domain.entities.store_access import AccessLevel

F = TypeVar("F", bound=Callable)

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

ALLOW_IN_READ_ONLY = "allow_in_read_only"
ALLOW_IN_ARCHIVED = "allow_in_archived"
DENY_IN_READ_ONLY = "deny_in_read_only"


def _mark(flag: str) -> Callable[[F], F]:
    def decorator(endpoint: F) -> F:
        flags = set(getattr(endpoint, "__subscription_policy__", ()))
        flags.add(flag)
        endpoint.__subscription_policy__ = frozenset(flags)  # type: ignore[attr-defined]
        return endpoint

    return decorator


allow_in_read_only = _mark(ALLOW_IN_READ_ONLY)
"""Escritura permitida en modo consulta (pagar, enviar ventas de antes del corte...)."""

allow_in_archived = _mark(ALLOW_IN_ARCHIVED)
"""Ruta disponible para una tienda archivada (plan, pagos, exportar)."""

deny_in_read_only = _mark(DENY_IN_READ_ONLY)
"""Lectura que se bloquea en modo consulta porque cuesta (se usa poco)."""


def policy_flags(endpoint: Callable | None) -> frozenset[str]:
    return frozenset(getattr(endpoint, "__subscription_policy__", ()))


def is_allowed(level: str, method: str, flags: frozenset[str]) -> bool:
    if level == AccessLevel.FULL:
        return True
    if level == AccessLevel.ARCHIVED:
        return ALLOW_IN_ARCHIVED in flags
    if level == AccessLevel.READ_ONLY:
        if method.upper() in SAFE_METHODS:
            return DENY_IN_READ_ONLY not in flags
        return ALLOW_IN_READ_ONLY in flags or ALLOW_IN_ARCHIVED in flags
    return False


def enforce_subscription_policy(request: Request, *, access_level: str, role: str, reason: str = "ok") -> None:
    if access_level == AccessLevel.FULL:
        return
    route = request.scope.get("route")
    endpoint = getattr(route, "endpoint", None) or request.scope.get("endpoint")
    if is_allowed(access_level, request.method, policy_flags(endpoint)):
        return
    raise SubscriptionAccessError(access_level=access_level, can_pay=role == "owner", reason=reason)
