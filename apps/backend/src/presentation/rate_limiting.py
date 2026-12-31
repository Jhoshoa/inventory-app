"""Respuesta común cuando un límite de peticiones se agota.

Siempre 429 con `Retry-After` (segundos) y un mensaje que dice cuánto esperar. La web y la
app esperan ese tiempo y reintentan solas cuando es corto, así que con uso normal nadie
ve el aviso.
"""

import hashlib
import logging

from fastapi import HTTPException

from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    InMemoryRateLimiter,
    RateDecision,
)

logger = logging.getLogger("src.rate_limit")

# Un aviso en el log por llave y minuto: una inundación no llena el disco de líneas iguales.
_log_once = InMemoryRateLimiter(max_requests=1, window_seconds=60)


def wait_text(seconds: int) -> str:
    """`Retry-After` en palabras: "unos segundos", "1 minuto", "5 minutos", "1 hora"."""
    if seconds < 60:
        return "unos segundos"
    minutes = -(-seconds // 60)
    if minutes < 60:
        return "1 minuto" if minutes == 1 else f"{minutes} minutos"
    hours = -(-minutes // 60)
    return "1 hora" if hours == 1 else f"{hours} horas"


def log_rate_limited(kind: str, key: str, path: str, retry_after: int) -> None:
    """Para saber si un usuario real llega a un límite (y subirlo). Sin tokens ni correos."""
    if _log_once.is_allowed(f"{kind}:{key}"):
        logger.warning("rate_limited kind=%s key=%s path=%s retry_after=%s", kind, key, path, retry_after)


def rate_limited(decision: RateDecision, message: str, *, kind: str, key: str, path: str = "") -> HTTPException:
    """El 429 de un endpoint. `message` termina en la espera: "... Intenta de nuevo en {wait}."."""
    log_rate_limited(kind, key, path, decision.retry_after)
    return HTTPException(
        status_code=429,
        detail=message.format(wait=wait_text(decision.retry_after)),
        headers={"Retry-After": str(decision.retry_after)},
    )


def private_key(value: str) -> str:
    """Huella corta para el log en vez de un correo o un token."""
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:12]


def enforce(limiter, key: str, message: str, *, kind: str, path: str = "", log_key: str | None = None) -> None:
    """Cuenta una petición de `key` y corta con 429 si ya no hay cupo.

    `log_key`: lo que se escribe en el log en lugar de `key` (si `key` es un correo).
    """
    decision = limiter.hit(key)
    if not decision.allowed:
        raise rate_limited(decision, message, kind=kind, key=log_key or key, path=path)
