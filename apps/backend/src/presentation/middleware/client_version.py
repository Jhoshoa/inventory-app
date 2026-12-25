"""Versión mínima de la app móvil (plan móvil, fase B1).

Una app publicada en la tienda no se actualiza sola: un teléfono puede quedar meses con
una versión vieja. La app manda `X-Client-Platform` (android/ios) y `X-Client-Version`
(semver de la app) en cada llamada; si es más vieja que `MOBILE_MIN_VERSION`, la API
responde 426 y la app muestra "Actualiza la app".

- La web no manda estas cabeceras: nunca se bloquea.
- Sin `MOBILE_MIN_VERSION` (vacío) no se exige nada.
- `/health` y la documentación nunca se bloquean.
- Una versión que no se entiende se trata como vieja solo si hay mínimo configurado
  (mejor pedir actualizar que aceptar a ciegas a un cliente desconocido).
"""

import re

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from src.config.settings import settings

PLATFORM_HEADER = "x-client-platform"
VERSION_HEADER = "x-client-version"
MOBILE_PLATFORMS = frozenset({"android", "ios"})
_EXEMPT_PREFIXES = ("/health", "/docs", "/redoc", "/openapi.json")
_VERSION = re.compile(r"^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?")

UPDATE_REQUIRED_DETAIL = "Hay una versión nueva de la app. Actualízala desde la tienda para seguir usándola."


def parse_version(value: str | None) -> tuple[int, int, int] | None:
    """'1.4.2' → (1, 4, 2); '1.4' → (1, 4, 0); basura → None. Ignora sufijos (-beta)."""
    if not value:
        return None
    match = _VERSION.match(value)
    if not match:
        return None
    return tuple(int(part or 0) for part in match.groups())  # type: ignore[return-value]


def requires_update(platform: str | None, version: str | None, minimum: str | None) -> bool:
    if not minimum or not minimum.strip():
        return False
    if (platform or "").strip().lower() not in MOBILE_PLATFORMS:
        return False
    required = parse_version(minimum)
    if required is None:
        return False  # mínimo mal configurado: no bloquear a todos por un error de config
    current = parse_version(version)
    return current is None or current < required


def add_client_version_middleware(app: FastAPI) -> None:
    @app.middleware("http")
    async def client_version(request: Request, call_next):
        if request.method == "OPTIONS" or request.url.path.startswith(_EXEMPT_PREFIXES):
            return await call_next(request)
        minimum = settings.MOBILE_MIN_VERSION
        if requires_update(request.headers.get(PLATFORM_HEADER), request.headers.get(VERSION_HEADER), minimum):
            return JSONResponse(
                status_code=426,
                content={
                    "error": "app_update_required",
                    "detail": UPDATE_REQUIRED_DETAIL,
                    "min_version": minimum.strip(),
                },
            )
        return await call_next(request)
