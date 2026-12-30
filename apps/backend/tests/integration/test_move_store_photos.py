"""Mover las fotos de una tienda entre Cloudinary y R2 (scripts/move_store_photos.py)."""

from uuid import UUID

import httpx
import pytest
from sqlalchemy import select, update

from src.application.ports.photo_storage import IPhotoStorage
from src.infrastructure.database.models import ProductModel, StoreModel
from src.infrastructure.services import photo_storages as storages_module
from src.infrastructure.services.photo_migration import STORE_IMAGE_FIELDS, PhotoMoveError, move_store_photos
from src.infrastructure.services.photo_storages import PhotoStorages
from src.presentation.api.v1 import store as store_api

PUBLIC = "https://fotos.ejemplo.test"
CLOUD = "https://res.cloudinary.com/demo/image/upload/v1"
STORE, OTHER = UUID(int=9300), UUID(int=9301)
P1, P2, P3, P4, P5 = (UUID(int=9400 + i) for i in range(5))


class FakeStorage(IPhotoStorage):
    def __init__(self, name: str):
        self.name = name
        self.uploaded: list[tuple[str, bytes]] = []
        self.deleted: list[str] = []
        self.on_upload = None

    async def upload(self, image_bytes: bytes, public_id: str) -> str:
        if self.on_upload:
            await self.on_upload(public_id)
        self.uploaded.append((public_id, image_bytes))
        if self.name == "r2":
            return f"{PUBLIC}/{public_id}/large.webp"
        return f"{CLOUD}/{public_id}.jpg"

    async def delete(self, public_id: str) -> None:
        self.deleted.append(public_id)


def _downloads(fail: set[str] | None = None) -> httpx.AsyncClient:
    def handler(request: httpx.Request) -> httpx.Response:
        if fail and str(request.url) in fail:
            return httpx.Response(503)
        return httpx.Response(200, content=b"bytes-de:" + str(request.url).encode())

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


@pytest.fixture
async def shop(db_session, monkeypatch):
    monkeypatch.setattr(storages_module.settings, "R2_PUBLIC_URL", PUBLIC)
    db_session.add_all(
        [
            StoreModel(
                id=STORE,
                name="Bazar",
                photo_provider="cloudinary",
                storefront_logo_url=f"{CLOUD}/stores/{STORE}/storefront-logo.png",
                storefront_banner_url="https://otro.com/banner.jpg",
            ),
            StoreModel(id=OTHER, name="Otra"),
        ]
    )
    await db_session.flush()
    rows = [
        (P1, STORE, f"{CLOUD}/products/{STORE}/{P1}_1.jpg"),
        (P2, STORE, f"{CLOUD}/products/{STORE}/{P2}_1.jpg"),
        (P3, STORE, f"{CLOUD}/products/{OTHER}/foto-ajena.jpg"),  # dirección de otra tienda
        (P4, STORE, None),
        (P5, OTHER, f"{CLOUD}/products/{OTHER}/{P5}_1.jpg"),
    ]
    for product_id, store_id, url in rows:
        db_session.add(ProductModel(id=product_id, store_id=store_id, name=f"P{product_id.int}", price=1, photo_url=url, version=1))
    await db_session.commit()
    cloud, r2 = FakeStorage("cloudinary"), FakeStorage("r2")
    return db_session, cloud, r2, PhotoStorages(cloud, r2)


async def _url(session, product_id):
    return (await session.execute(select(ProductModel.photo_url, ProductModel.version).where(ProductModel.id == product_id))).one()


def test_store_image_names_match_the_api():
    assert {field: name for field, name in store_api._STOREFRONT_IMAGES.values()} == STORE_IMAGE_FIELDS


async def test_dry_run_only_counts(shop):
    session, cloud, r2, storages = shop
    report = await move_store_photos(session, storages, STORE, "r2", dry_run=True, client=_downloads())
    assert (report.pending, report.not_ours, report.moved) == (3, 2, 0)
    assert r2.uploaded == [] and cloud.deleted == []
    assert (await session.get(StoreModel, STORE)).photo_provider == "cloudinary"


async def test_moves_products_and_store_images_to_r2(shop):
    session, cloud, r2, storages = shop
    report = await move_store_photos(session, storages, STORE, "r2", client=_downloads())

    assert report.as_dict() | {"failed_ids": []} == {
        "store_id": str(STORE), "target": "r2", "dry_run": False, "pending": 3, "moved": 3,
        "already_there": 0, "not_ours": 2, "changed_meanwhile": 0, "failed": 0, "failed_ids": [], "errors": [],
    }
    session.expire_all()
    url, version = await _url(session, P1)
    assert url.startswith(f"{PUBLIC}/products/{STORE}/{P1}_") and url.endswith("/large.webp")
    assert version == 2  # la app la baja al sincronizar
    store = await session.get(StoreModel, STORE)
    assert store.photo_provider == "r2"
    assert store.storefront_logo_url.startswith(f"{PUBLIC}/stores/{STORE}/storefront-logo_")
    assert store.storefront_banner_url == "https://otro.com/banner.jpg"
    # Se subió lo descargado y se borró la vieja, solo las de esta tienda.
    assert any(data == f"bytes-de:{CLOUD}/products/{STORE}/{P1}_1.jpg".encode() for _, data in r2.uploaded)
    assert sorted(cloud.deleted) == sorted([f"products/{STORE}/{P1}_1", f"products/{STORE}/{P2}_1", f"stores/{STORE}/storefront-logo"])
    assert (await _url(session, P3))[0] == f"{CLOUD}/products/{OTHER}/foto-ajena.jpg"
    assert (await _url(session, P5))[0] == f"{CLOUD}/products/{OTHER}/{P5}_1.jpg"

    again = await move_store_photos(session, storages, STORE, "r2", client=_downloads())
    assert (again.pending, again.moved, again.already_there) == (0, 0, 3)


async def test_a_failed_download_keeps_the_photo_and_a_rerun_finishes(shop):
    session, cloud, r2, storages = shop
    broken = f"{CLOUD}/products/{STORE}/{P2}_1.jpg"
    report = await move_store_photos(session, storages, STORE, "r2", client=_downloads(fail={broken}))
    assert (report.moved, len(report.failed)) == (2, 1)
    assert report.failed == [str(P2)]
    assert report.errors == [f"{P2}: PhotoMoveError: descarga 503"]
    session.expire_all()
    assert (await _url(session, P2)) == (broken, 1)
    assert f"products/{STORE}/{P2}_1" not in cloud.deleted

    rerun = await move_store_photos(session, storages, STORE, "r2", client=_downloads())
    assert (rerun.moved, rerun.already_there, rerun.failed) == (1, 2, [])


async def test_a_photo_changed_during_the_move_is_left_alone(shop):
    session, cloud, r2, storages = shop

    async def someone_edits(public_id: str) -> None:
        if public_id.startswith(f"products/{STORE}/{P1}_"):
            await session.execute(update(ProductModel).where(ProductModel.id == P1).values(photo_url=f"{CLOUD}/products/{STORE}/{P1}_2.jpg"))
            await session.commit()

    r2.on_upload = someone_edits
    report = await move_store_photos(session, storages, STORE, "r2", concurrency=1, client=_downloads())
    assert report.changed_meanwhile == 1
    session.expire_all()
    assert (await _url(session, P1))[0] == f"{CLOUD}/products/{STORE}/{P1}_2.jpg"
    copy = next(pid for pid, _ in r2.uploaded if pid.startswith(f"products/{STORE}/{P1}_"))
    assert copy in r2.deleted  # la copia no queda suelta
    assert f"products/{STORE}/{P1}_2" not in cloud.deleted


async def test_back_from_r2_to_cloudinary(shop):
    session, cloud, r2, storages = shop
    await move_store_photos(session, storages, STORE, "r2", client=_downloads())
    report = await move_store_photos(session, storages, STORE, "cloudinary", client=_downloads())
    assert report.moved == 3
    session.expire_all()
    assert (await _url(session, P1))[0].startswith(f"{CLOUD}/products/{STORE}/{P1}_")
    assert len(r2.deleted) == 3
    assert (await session.get(StoreModel, STORE)).photo_provider == "cloudinary"


async def test_refuses_r2_when_not_configured_or_unknown_store(shop):
    session, cloud, _, _ = shop
    with pytest.raises(PhotoMoveError, match="R2 no está configurado"):
        await move_store_photos(session, PhotoStorages(cloud, None), STORE, "r2")
    with pytest.raises(PhotoMoveError, match="Tienda no encontrada"):
        await move_store_photos(session, PhotoStorages(cloud, None), UUID(int=1), "cloudinary")
    with pytest.raises(PhotoMoveError, match="Destino desconocido"):
        await move_store_photos(session, PhotoStorages(cloud, None), STORE, "s3")
