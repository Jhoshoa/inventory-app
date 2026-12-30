import re
from urllib.parse import urlparse

import cloudinary
import cloudinary.utils
import httpx

from src.application.ports.photo_storage import IPhotoStorage
from src.config.settings import settings

_CLOUDINARY_URL_PATTERN = re.compile(
    r"https?://res\.cloudinary\.com/[^/]+/image/upload/(?:v\d+/)?(.+)\.\w+$"
)


def parse_public_id_from_url(url: str) -> str | None:
    match = _CLOUDINARY_URL_PATTERN.match(url)
    if match:
        return match.group(1)
    path = urlparse(url).path
    if "/upload/" in path:
        parts = path.split("/upload/")[1]
        parts = re.sub(r"^v\d+/", "", parts)
        parts = re.sub(r"\.\w+$", "", parts)
        return parts
    return None


class CloudinaryUploadError(Exception):
    """Cloudinary no aceptó la foto. El mensaje es apto para mostrar (sin claves)."""


# Una foto por datos móviles puede tardar; Cloudinary responde en 1–3 s normalmente.
_TIMEOUT = httpx.Timeout(60.0, connect=10.0)
# Un cliente por proceso (cada worker de gunicorn tiene el suyo): reutiliza conexiones.
_shared_client: httpx.AsyncClient | None = None


def _client() -> httpx.AsyncClient:
    global _shared_client
    if _shared_client is None or _shared_client.is_closed:
        _shared_client = httpx.AsyncClient(timeout=_TIMEOUT)
    return _shared_client


async def close_cloudinary_client() -> None:
    global _shared_client
    if _shared_client is not None and not _shared_client.is_closed:
        await _shared_client.aclose()
    _shared_client = None


class CloudinaryPhotoStorage(IPhotoStorage):
    """
    Sube y borra fotos en Cloudinary sin frenar al resto de la API.

    El SDK oficial de Cloudinary para Python solo tiene llamadas que bloquean: mientras sube
    una foto, el worker no atiende a nadie más. Acá se usa el SDK solo para armar y firmar los
    parámetros (igual que él) y el envío va con httpx, que es asíncrono.
    """

    def __init__(self, client: httpx.AsyncClient | None = None):
        cloudinary.config(
            cloud_name=settings.CLOUDINARY_CLOUD_NAME,
            api_key=settings.CLOUDINARY_API_KEY,
            api_secret=settings.CLOUDINARY_API_SECRET,
        )
        self._http = client

    async def upload(self, image_bytes: bytes, public_id: str) -> str:
        params = cloudinary.utils.build_upload_params(
            public_id=public_id,
            resource_type="image",
            quality="auto:good",
            width=800,
            fetch_format="auto",
        )
        result = await self._call("upload", params, files={"file": ("photo", image_bytes)})
        url = result.get("secure_url")
        if not url:
            raise CloudinaryUploadError("Cloudinary no devolvió la dirección de la foto.")
        return url

    async def delete(self, public_id: str) -> None:
        await self._call("destroy", {"public_id": public_id, "invalidate": True})

    async def _call(self, action: str, params: dict, files: dict | None = None) -> dict:
        # Como el SDK: sin valores vacíos, con timestamp, firmados con el secreto.
        clean = {key: value for key, value in params.items() if value is not None and value != ""}
        clean.setdefault("timestamp", cloudinary.utils.now())
        signed = cloudinary.utils.sign_request(clean, {})
        url = cloudinary.utils.cloudinary_api_url(action, resource_type="image")
        try:
            response = await (self._http or _client()).post(url, data=signed, files=files)
        except httpx.HTTPError as exc:
            raise CloudinaryUploadError(f"No se pudo conectar con Cloudinary ({type(exc).__name__}).") from exc
        try:
            body = response.json()
        except ValueError:
            body = {}
        if response.status_code >= 400 or "error" in body:
            message = (body.get("error") or {}).get("message") or f"HTTP {response.status_code}"
            raise CloudinaryUploadError(f"Cloudinary rechazó el pedido: {message}")
        return body
