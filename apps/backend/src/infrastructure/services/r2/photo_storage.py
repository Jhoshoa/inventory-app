"""
Fotos en Cloudflare R2 (compatible con S3), sin frenar a la API.

- Las tres versiones (variants.py) se arman en un hilo: es trabajo de CPU.
- Se suben a la vez con httpx (asíncrono). botocore solo firma cada pedido (AWS SigV4, la
  misma firma que usa el SDK oficial); no hace la conexión.
- Cada foto tiene su propia carpeta con un nombre único (lleva la hora): nunca se pisa, así
  Cloudflare la puede guardar en caché un año ("immutable").

La dirección que se guarda en la base es la de `large.webp`; la web y la app piden
`thumb.webp` o `card.webp` cambiando el final (packages/core/src/images).
"""

import asyncio
import hashlib
import logging
from urllib.parse import quote

import httpx
from botocore.auth import S3SigV4Auth
from botocore.awsrequest import AWSRequest
from botocore.credentials import Credentials

from src.application.ports.photo_storage import IPhotoStorage
from src.infrastructure.services.r2.variants import VARIANT_NAMES, make_variants

logger = logging.getLogger(__name__)

CACHE_CONTROL = "public, max-age=31536000, immutable"
_TIMEOUT = httpx.Timeout(60.0, connect=10.0)
_shared_client: httpx.AsyncClient | None = None


def _client() -> httpx.AsyncClient:
    global _shared_client
    if _shared_client is None or _shared_client.is_closed:
        _shared_client = httpx.AsyncClient(timeout=_TIMEOUT)
    return _shared_client


async def close_r2_client() -> None:
    global _shared_client
    if _shared_client is not None and not _shared_client.is_closed:
        await _shared_client.aclose()
    _shared_client = None


class R2UploadError(Exception):
    """R2 no aceptó el pedido. El mensaje es apto para el log (sin claves)."""


class R2PhotoStorage(IPhotoStorage):
    def __init__(
        self,
        *,
        endpoint: str,
        bucket: str,
        access_key_id: str,
        secret_access_key: str,
        public_url: str,
        client: httpx.AsyncClient | None = None,
    ):
        self._endpoint = endpoint.rstrip("/")
        self._bucket = bucket
        self._credentials = Credentials(access_key_id, secret_access_key)
        self.public_url = public_url.rstrip("/")
        self._http = client

    async def upload(self, image_bytes: bytes, public_id: str) -> str:
        variants = await asyncio.to_thread(make_variants, image_bytes)
        results = await asyncio.gather(
            *(self._put(f"{public_id}/{name}.webp", data) for name, data in variants.items()),
            return_exceptions=True,
        )
        failed = [result for result in results if isinstance(result, BaseException)]
        if failed:
            # No dejar versiones sueltas si alguna falló.
            await self.delete(public_id)
            raise failed[0]
        return f"{self.public_url}/{public_id}/large.webp"

    async def delete(self, public_id: str) -> None:
        results = await asyncio.gather(
            *(self._send("DELETE", f"{public_id}/{name}.webp") for name in VARIANT_NAMES),
            return_exceptions=True,
        )
        for result in results:
            if isinstance(result, BaseException):
                logger.warning("r2.delete_failed", extra={"public_id": public_id, "error": str(result)[:200]})

    async def _put(self, key: str, data: bytes) -> None:
        await self._send("PUT", key, data, {"Content-Type": "image/webp", "Cache-Control": CACHE_CONTROL})

    async def _send(self, method: str, key: str, body: bytes = b"", headers: dict[str, str] | None = None) -> None:
        url = f"{self._endpoint}/{self._bucket}/{quote(key, safe='/')}"
        request = AWSRequest(
            method=method,
            url=url,
            data=body,
            headers={**(headers or {}), "X-Amz-Content-SHA256": hashlib.sha256(body).hexdigest()},
        )
        S3SigV4Auth(self._credentials, "s3", "auto").add_auth(request)
        try:
            response = await (self._http or _client()).request(method, url, content=body, headers=dict(request.headers.items()))
        except httpx.HTTPError as exc:
            raise R2UploadError(f"No se pudo conectar con R2 ({type(exc).__name__}).") from exc
        # Borrar algo que ya no está no es un error.
        if response.status_code >= 400 and not (method == "DELETE" and response.status_code == 404):
            raise R2UploadError(f"R2 respondió {response.status_code} a {method} {key}")
