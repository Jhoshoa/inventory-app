"""
Dónde van y dónde están las fotos: Cloudinary o Cloudflare R2.

- **Para subir** manda la tienda: lo elegido en Plataforma (`stores.photo_provider`) o, si no
  eligió, `PHOTO_PROVIDER_DEFAULT`. Si R2 no está configurado, va a Cloudinary.
- **Para borrar** manda la dirección de la foto, no la tienda: si una tienda cambia de
  servicio, sus fotos viejas se siguen viendo y se borran donde están.
"""

import logging
import re
from dataclasses import dataclass

from src.application.ports.photo_storage import IPhotoStorage
from src.config.settings import settings
from src.infrastructure.services.cloudinary.photo_storage import parse_public_id_from_url
from src.infrastructure.services.r2.variants import VARIANT_NAMES

logger = logging.getLogger(__name__)

PROVIDERS = ("cloudinary", "r2")
CLOUDINARY_PREFIX = "https://res.cloudinary.com/"
_SAFE_FOLDER = re.compile(r"[A-Za-z0-9_\-./]+")


@dataclass(frozen=True)
class PhotoLocation:
    provider: str
    public_id: str


def r2_public_id(url: str, public_url: str | None = None) -> str | None:
    """`https://fotos.x/products/s/p_1/large.webp` → `products/s/p_1`."""
    base = (public_url if public_url is not None else settings.R2_PUBLIC_URL).rstrip("/")
    if not base or not url.startswith(f"{base}/"):
        return None
    path = url[len(base) + 1 :]
    folder, _, file = path.rpartition("/")
    if not folder or file not in {f"{name}.webp" for name in VARIANT_NAMES}:
        return None
    # Solo nombres como los que arma la API. Con "..", "." o "//" una dirección puesta a mano
    # (CSV, PATCH) pasaría por "de esta tienda" y, al normalizarse, borraría la foto de otra.
    if not _SAFE_FOLDER.fullmatch(folder) or any(part in {"", ".", ".."} for part in folder.split("/")):
        return None
    return folder


def locate_photo(url: str | None) -> PhotoLocation | None:
    if not url:
        return None
    if url.startswith(CLOUDINARY_PREFIX):
        public_id = parse_public_id_from_url(url)
        return PhotoLocation("cloudinary", public_id) if public_id else None
    public_id = r2_public_id(url)
    return PhotoLocation("r2", public_id) if public_id else None


def is_hosted_photo_url(url: str | None) -> bool:
    """Una imagen que la web puede mostrar (la CSP solo deja Cloudinary y nuestro R2)."""
    return locate_photo(url) is not None


class PhotoStorages:
    def __init__(self, cloudinary: IPhotoStorage, r2: IPhotoStorage | None, default: str | None = None):
        self._storages: dict[str, IPhotoStorage] = {"cloudinary": cloudinary}
        if r2 is not None:
            self._storages["r2"] = r2
        self._default = default or settings.PHOTO_PROVIDER_DEFAULT

    @property
    def r2_enabled(self) -> bool:
        return "r2" in self._storages

    def provider_for(self, chosen: str | None) -> str:
        provider = chosen or self._default
        if provider not in self._storages:
            if provider == "r2":
                logger.warning("photos.r2_not_configured: la foto va a Cloudinary")
            return "cloudinary"
        return provider

    async def upload(self, provider: str, image_bytes: bytes, public_id: str) -> str:
        return await self._storages[self.provider_for(provider)].upload(image_bytes, public_id)

    async def delete_url(self, url: str | None, *, owned_prefix: str | None = None) -> bool:
        """
        Borra la foto donde esté. Con `owned_prefix` solo si es de esa tienda: `photo_url`
        puede venir de un CSV o un PATCH con la dirección de otra tienda. Nunca lanza.
        """
        location = locate_photo(url)
        if location is None:
            return False
        if owned_prefix and not location.public_id.startswith(owned_prefix):
            return False
        storage = self._storages.get(location.provider)
        if storage is None:
            logger.warning("photos.cannot_delete", extra={"provider": location.provider, "public_id": location.public_id})
            return False
        try:
            await storage.delete(location.public_id)
        except Exception as exc:  # noqa: BLE001 - borrar es "mejor esfuerzo"
            logger.warning("photos.delete_failed", extra={"public_id": location.public_id, "error": str(exc)[:200]})
            return False
        return True
