"""
Mover las fotos de una tienda de Cloudinary a R2 (o al revés). Lo usa
scripts/move_store_photos.py.

Por cada foto: se descarga, se sube al destino con un nombre nuevo, se cambia la dirección en
la base (solo si nadie la cambió mientras) y recién después se borra la vieja. Si algo falla,
la foto se queda donde estaba y se sigue con la próxima. Correrlo de nuevo retoma lo que faltó:
las que ya están en el destino se saltan.

Primero se fija la tienda en el destino, así las fotos que suban mientras ya van ahí.
"""

import asyncio
import logging
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID

import httpx
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.infrastructure.database.models import ProductModel, StoreModel
from src.infrastructure.services.photo_storages import PROVIDERS, PhotoStorages, locate_photo

logger = logging.getLogger(__name__)

# Campo de la tienda -> nombre de la imagen (igual que _STOREFRONT_IMAGES en api/v1/store.py).
STORE_IMAGE_FIELDS = {
    "storefront_logo_url": "storefront-logo",
    "storefront_banner_url": "storefront-banner",
    "storefront_payment_qr_url": "payment-qr",
}
MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024
MAX_CONCURRENCY = 16


@dataclass
class _Photo:
    kind: str  # "product" | nombre del campo de la tienda
    row_id: UUID
    url: str
    owned_prefix: str
    new_public_id: str


@dataclass
class MoveReport:
    store_id: str
    target: str
    dry_run: bool
    pending: int = 0
    moved: int = 0
    already_there: int = 0
    not_ours: int = 0
    changed_meanwhile: int = 0
    failed: list[str] = field(default_factory=list)
    # Por qué falló cada una (sin datos de personas: códigos y tipos de error).
    errors: list[str] = field(default_factory=list)

    def fail(self, row_id: UUID, reason: str) -> None:
        self.failed.append(str(row_id))
        self.errors.append(f"{row_id}: {reason[:160]}")

    def as_dict(self) -> dict:
        return {
            "store_id": self.store_id,
            "target": self.target,
            "dry_run": self.dry_run,
            "pending": self.pending,
            "moved": self.moved,
            "already_there": self.already_there,
            "not_ours": self.not_ours,
            "changed_meanwhile": self.changed_meanwhile,
            "failed": len(self.failed),
            # Solo ids: nada de datos de personas.
            "failed_ids": self.failed[:20],
            "errors": self.errors[:10],
        }


class PhotoMoveError(Exception):
    pass


async def _download(client: httpx.AsyncClient, url: str) -> bytes:
    async with client.stream("GET", url) as response:
        if response.status_code != 200:
            raise PhotoMoveError(f"descarga {response.status_code}")
        data = bytearray()
        async for chunk in response.aiter_bytes():
            data.extend(chunk)
            if len(data) > MAX_DOWNLOAD_BYTES:
                raise PhotoMoveError("la foto es demasiado grande")
        return bytes(data)


def _stamp() -> int:
    return int(time.time() * 1000)


async def move_store_photos(
    session: AsyncSession,
    storages: PhotoStorages,
    store_id: UUID,
    target: str,
    *,
    dry_run: bool = False,
    concurrency: int = 4,
    client: httpx.AsyncClient | None = None,
) -> MoveReport:
    if target not in PROVIDERS:
        raise PhotoMoveError(f"Destino desconocido: {target} (cloudinary o r2)")
    if target == "r2" and not storages.r2_enabled:
        raise PhotoMoveError("R2 no está configurado (faltan las variables R2_*).")
    store = await session.get(StoreModel, store_id)
    if store is None:
        raise PhotoMoveError("Tienda no encontrada")

    report = MoveReport(store_id=str(store_id), target=target, dry_run=dry_run)
    photos: list[_Photo] = []

    def consider(kind: str, row_id: UUID, url: str | None, owned_prefix: str, new_public_id: str) -> None:
        location = locate_photo(url)
        if location is None or not location.public_id.startswith(owned_prefix):
            # Dirección externa o de otra tienda: no se toca.
            report.not_ours += 1 if url else 0
            return
        if location.provider == target:
            report.already_there += 1
            return
        photos.append(_Photo(kind, row_id, url, owned_prefix, new_public_id))

    rows = await session.execute(
        select(ProductModel.id, ProductModel.photo_url).where(
            ProductModel.store_id == store_id,
            ProductModel.deleted_at.is_(None),
            ProductModel.photo_url.is_not(None),
        )
    )
    for product_id, url in rows.all():
        consider("product", product_id, url, f"products/{store_id}/", f"products/{store_id}/{product_id}")
    for column, name in STORE_IMAGE_FIELDS.items():
        consider(column, store_id, getattr(store, column), f"stores/{store_id}/", f"stores/{store_id}/{name}")
    report.pending = len(photos)

    if dry_run:
        return report

    # Las fotos que suban mientras se mueve ya van al destino.
    await session.execute(update(StoreModel).where(StoreModel.id == store_id).values(photo_provider=target))
    await session.commit()

    db_lock = asyncio.Lock()  # una sola sesión: los cambios en la base van de a uno
    limit = asyncio.Semaphore(max(1, min(concurrency, MAX_CONCURRENCY)))
    own_client = client is None
    http = client or httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=10.0), follow_redirects=False)

    async def move(photo: _Photo) -> None:
        async with limit:
            try:
                data = await _download(http, photo.url)
                new_url = await storages.upload(target, data, f"{photo.new_public_id}_{_stamp()}")
            except Exception as exc:  # noqa: BLE001 - se sigue con las demás
                logger.warning("photo_move.failed", extra={"row_id": str(photo.row_id), "error": str(exc)[:200]})
                report.fail(photo.row_id, f"{type(exc).__name__}: {exc}")
                return

            async with db_lock:
                try:
                    if photo.kind == "product":
                        result = await session.execute(
                            update(ProductModel)
                            .where(ProductModel.id == photo.row_id, ProductModel.photo_url == photo.url)
                            # version + updated_at: la app la baja en la próxima sincronización.
                            .values(photo_url=new_url, version=ProductModel.version + 1, updated_at=datetime.now(UTC))
                        )
                    else:
                        column = getattr(StoreModel, photo.kind)
                        result = await session.execute(
                            update(StoreModel)
                            .where(StoreModel.id == photo.row_id, column == photo.url)
                            .values({photo.kind: new_url})
                        )
                    await session.commit()
                except Exception as exc:  # noqa: BLE001
                    await session.rollback()
                    logger.warning("photo_move.db_failed", extra={"row_id": str(photo.row_id), "error": str(exc)[:200]})
                    report.fail(photo.row_id, f"base de datos: {type(exc).__name__}")
                    await storages.delete_url(new_url)
                    return

            if result.rowcount == 0:
                # La cambiaron o la quitaron mientras: se deja lo que pusieron y se borra la copia.
                report.changed_meanwhile += 1
                await storages.delete_url(new_url)
                return
            report.moved += 1
            await storages.delete_url(photo.url, owned_prefix=photo.owned_prefix)

    try:
        await asyncio.gather(*(move(photo) for photo in photos))
    finally:
        if own_client:
            await http.aclose()
    return report
