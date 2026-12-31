"""Tamaño máximo de una petición (`MAX_REQUEST_BODY_MB`, 6 MB por defecto).

Sin esto, cualquiera con sesión podía mandar un cuerpo gigante: el servidor lo recibía
entero (a memoria o a disco) antes de que el endpoint revisara nada. Con esto:

- Con `Content-Length` (lo normal: navegador, app, curl) se rechaza **antes de leer**
  nada, con 413.
- Sin `Content-Length` (envío "chunked") se cuenta lo que va llegando y se corta en
  cuanto pasa el máximo.

El máximo alcanza para lo más grande que se manda de verdad: una foto (`MAX_IMAGE_SIZE_MB`,
5 MB), un CSV de 5000 filas o un envío de sync grande. Es puro ASGI: no lee ni copia el
cuerpo, solo cuenta bytes.
"""

import json

from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from src.config.settings import settings

TOO_LARGE_DETAIL = "El archivo o los datos enviados son demasiado grandes."


class _BodyTooLarge(HTTPException):
    """Se levanta al leer de más: la convierte en 413 el manejo de errores de Starlette."""

    def __init__(self) -> None:
        super().__init__(status_code=413, detail=TOO_LARGE_DETAIL)


class BodySizeLimitMiddleware:
    def __init__(self, app: ASGIApp, max_bytes: int | None = None) -> None:
        self.app = app
        self._max_bytes = max_bytes

    @property
    def max_bytes(self) -> int:
        return self._max_bytes if self._max_bytes is not None else settings.max_request_body_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        limit = self.max_bytes
        declared = _content_length(scope)
        if declared is not None and declared > limit:
            await _reject(send)
            return

        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise _BodyTooLarge()
            return message

        await self.app(scope, limited_receive, send)


def _content_length(scope: Scope) -> int | None:
    for name, value in scope.get("headers", []):
        if name == b"content-length":
            try:
                return int(value)
            except ValueError:
                return None
    return None


async def _reject(send: Send) -> None:
    body = json.dumps({"detail": TOO_LARGE_DETAIL}, ensure_ascii=False).encode()
    await send(
        {
            "type": "http.response.start",
            "status": 413,
            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
        }
    )
    await send({"type": "http.response.body", "body": body})
