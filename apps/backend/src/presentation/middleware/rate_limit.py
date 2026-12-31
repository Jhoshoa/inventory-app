"""Límite general de peticiones para toda la API (docs/despliegue/limites-de-peticiones.md).

No busca limitar el uso normal: solo frena a quien llama a la API con un script, una
prueba de estrés o un bug en bucle, para que no tumbe el servicio de los demás.

- **Con sesión** (`Authorization: Bearer`): se cuenta por persona, con la huella del
  token. Así las personas de un mismo WiFi (misma IP) no se gastan el cupo entre ellas,
  y nadie puede gastar el de otro: tendría que tener su token.
- **Sin sesión**: por IP (`RATE_LIMIT_GLOBAL_*`).
- **Techo por IP** para todo (`RATE_LIMIT_IP_MAX`): frena inundaciones desde una IP.
- **Tokens rechazados** por IP (`RATE_LIMIT_BAD_TOKEN_MAX`): quien inventa un token por
  petición (para tener cupo nuevo cada vez) queda frenado igual. Las sesiones vencidas
  no cuentan (docs/despliegue/limites-de-peticiones.md, "Sesiones vencidas").
- Las llamadas internas de la web (catálogo público armado en el servidor) no cuentan por
  IP: tienen sus propios límites por tienda.

Lo rechazado no llega a los endpoints (no se ejecuta nada), así que reintentar después
de `Retry-After` es seguro para cualquier método. Es ASGI puro: revisar el cupo es buscar
una llave en un diccionario.
"""

import hashlib

from fastapi import FastAPI
from starlette.requests import HTTPConnection
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from src.config.settings import settings
from src.infrastructure.auth.jwt_utils import is_expired
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    RateDecision,
    bad_token_rate_limiter,
    global_rate_limiter,
    ip_rate_limiter,
    user_rate_limiter,
)
from src.presentation.client_ip import client_ip, is_internal_call, rate_limit_key
from src.presentation.rate_limiting import log_rate_limited, wait_text

_EXCLUDED_PATH_PREFIXES = ("/health",)

_MESSAGES = {
    "user": "Estás haciendo demasiadas solicitudes seguidas. Intenta de nuevo en {wait}.",
    "anon": "Hay demasiadas solicitudes desde tu conexión. Intenta de nuevo en {wait}.",
    "ip": "Hay demasiadas solicitudes desde tu conexión. Intenta de nuevo en {wait}.",
    "bad_token": "Demasiados intentos con una sesión que no es válida. Intenta de nuevo en {wait}.",
}


def _bearer(header: str | None) -> str | None:
    if not header:
        return None
    scheme, _, value = header.partition(" ")
    value = value.strip()
    return value if scheme.lower() == "bearer" and value else None


def token_key(token: str) -> str:
    return "t:" + hashlib.sha256(token.encode("utf-8")).hexdigest()[:32]


class RateLimitMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or not settings.RATE_LIMIT_ENABLED
            or scope["method"] == "OPTIONS"
            or scope["path"].startswith(_EXCLUDED_PATH_PREFIXES)
        ):
            await self.app(scope, receive, send)
            return

        connection = HTTPConnection(scope)
        internal = is_internal_call(connection)
        ip = rate_limit_key(client_ip(connection))
        token = _bearer(connection.headers.get("authorization"))
        path = scope["path"]

        if token:
            if not internal:
                decision = bad_token_rate_limiter.peek(ip)
                if not decision.allowed:
                    await self._reject(scope, receive, send, decision, "bad_token", ip, path)
                    return
            key = token_key(token)
            decision = user_rate_limiter.hit(key)
            if not decision.allowed:
                await self._reject(scope, receive, send, decision, "user", key[:14], path)
                return
        elif not internal:
            decision = global_rate_limiter.hit(ip)
            if not decision.allowed:
                await self._reject(scope, receive, send, decision, "anon", ip, path)
                return

        if not internal:
            decision = ip_rate_limiter.hit(ip)
            if not decision.allowed:
                await self._reject(scope, receive, send, decision, "ip", ip, path)
                return

        if not token or internal:
            await self.app(scope, receive, send)
            return

        async def send_counting_rejected_tokens(message: Message) -> None:
            # Una sesión vencida no es un token inventado: es lo normal cada hora y el
            # cliente la renueva. Si contara, muchas personas detrás de una misma IP
            # (WiFi de la tienda, CGNAT de la operadora) se bloquearían entre ellas.
            # Rechazarla no cuesta nada (no va a Supabase), así que no hace falta frenarla.
            if message["type"] == "http.response.start" and message["status"] == 401 and not is_expired(token):
                bad_token_rate_limiter.hit(ip)
            await send(message)

        await self.app(scope, receive, send_counting_rejected_tokens)

    @staticmethod
    async def _reject(
        scope: Scope, receive: Receive, send: Send, decision: RateDecision, kind: str, key: str, path: str
    ) -> None:
        log_rate_limited(kind, key, path, decision.retry_after)
        response = JSONResponse(
            status_code=429,
            content={
                "error": "rate_limited",
                "detail": _MESSAGES[kind].format(wait=wait_text(decision.retry_after)),
                "retry_after": decision.retry_after,
            },
            headers={"Retry-After": str(decision.retry_after)},
        )
        await response(scope, receive, send)


def add_rate_limit_middleware(app: FastAPI) -> None:
    app.add_middleware(RateLimitMiddleware)
