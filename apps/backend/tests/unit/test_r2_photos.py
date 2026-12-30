import asyncio
import hashlib
import time
from io import BytesIO

import httpx
import pytest
from PIL import Image

from src.application.ports.photo_storage import IPhotoStorage, InvalidImageError
from src.infrastructure.services import photo_storages as storages_module
from src.infrastructure.services.photo_storages import PhotoStorages, locate_photo, r2_public_id
from src.infrastructure.services.r2 import variants as variants_module
from src.infrastructure.services.r2.photo_storage import CACHE_CONTROL, R2PhotoStorage, R2UploadError
from src.infrastructure.services.r2.variants import make_variants

SECRET = "secreto-r2-de-prueba"
PUBLIC = "https://fotos.ejemplo.test"


def _jpeg(width=1600, height=1200, color=(200, 30, 30), exif_orientation: int | None = None) -> bytes:
    image = Image.new("RGB", (width, height), color)
    out = BytesIO()
    if exif_orientation:
        exif = Image.Exif()
        exif[0x0112] = exif_orientation
        image.save(out, format="JPEG", exif=exif)
    else:
        image.save(out, format="JPEG")
    return out.getvalue()


def _size(data: bytes) -> tuple[int, int]:
    with Image.open(BytesIO(data)) as image:
        assert image.format == "WEBP"
        return image.size


# --- Las tres versiones ---


def test_three_webp_versions_with_the_sizes_the_apps_ask_for():
    versions = make_variants(_jpeg(1600, 1200))
    assert set(versions) == {"thumb", "card", "large"}
    assert _size(versions["thumb"]) == (200, 200)
    assert _size(versions["card"]) == (600, 450)
    assert _size(versions["large"]) == (1080, 810)
    assert len(versions["thumb"]) < len(versions["card"]) < len(versions["large"])


def test_small_photos_are_not_enlarged():
    versions = make_variants(_jpeg(400, 300))
    assert _size(versions["card"]) == (400, 300)
    assert _size(versions["large"]) == (400, 300)
    assert _size(versions["thumb"]) == (200, 200)


def test_phone_rotation_is_applied():
    # Orientación 6: la cámara la guardó acostada; se ve parada.
    versions = make_variants(_jpeg(1200, 800, exif_orientation=6))
    assert _size(versions["large"]) == (720, 1080)


def test_transparent_logo_keeps_its_transparency():
    image = Image.new("RGBA", (300, 300), (0, 0, 0, 0))
    out = BytesIO()
    image.save(out, format="PNG")
    with Image.open(BytesIO(make_variants(out.getvalue())["card"])) as card:
        assert card.mode == "RGBA"


def test_unreadable_image_is_a_clear_error():
    with pytest.raises(InvalidImageError):
        make_variants(b"\x89PNG\r\n\x1a\n" + b"0" * 64)


def test_too_many_pixels_is_rejected_before_decoding(monkeypatch):
    monkeypatch.setattr(variants_module, "MAX_PIXELS", 1000)
    with pytest.raises(InvalidImageError, match="megapíxeles"):
        make_variants(_jpeg(100, 100))


# --- El adaptador de R2 ---


def _r2(handler) -> R2PhotoStorage:
    return R2PhotoStorage(
        endpoint="https://cuenta123.r2.cloudflarestorage.com",
        bucket="fotos-bucket",
        access_key_id="AKIDPRUEBA",
        secret_access_key=SECRET,
        public_url=PUBLIC,
        client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )


async def test_upload_puts_three_signed_files_and_returns_the_large_url():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200)

    url = await _r2(handler).upload(_jpeg(), "products/s1/p1_123")

    assert url == f"{PUBLIC}/products/s1/p1_123/large.webp"
    assert sorted(str(r.url) for r in seen) == [
        f"https://cuenta123.r2.cloudflarestorage.com/fotos-bucket/products/s1/p1_123/{name}.webp"
        for name in ("card", "large", "thumb")
    ]
    for request in seen:
        assert request.method == "PUT"
        assert request.headers["content-type"] == "image/webp"
        assert request.headers["cache-control"] == CACHE_CONTROL
        body = request.read()
        assert request.headers["x-amz-content-sha256"] == hashlib.sha256(body).hexdigest()
        auth = request.headers["authorization"]
        assert auth.startswith("AWS4-HMAC-SHA256 Credential=AKIDPRUEBA/")
        assert "/auto/s3/aws4_request" in auth
        assert "SignedHeaders=" in auth and "Signature=" in auth
        assert SECRET not in str(request.headers)


async def test_if_one_file_fails_nothing_is_left_behind():
    calls: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        if request.method == "PUT" and request.url.path.endswith("card.webp"):
            return httpx.Response(500)
        return httpx.Response(200)

    with pytest.raises(R2UploadError):
        await _r2(handler).upload(_jpeg(), "products/s1/p1_123")
    deleted = sorted(path for method, path in calls if method == "DELETE")
    assert deleted == [f"/fotos-bucket/products/s1/p1_123/{name}.webp" for name in ("card", "large", "thumb")]


async def test_delete_removes_the_three_and_ignores_missing_ones():
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.method)
        return httpx.Response(404)

    await _r2(handler).delete("products/s1/p1_123")
    assert calls == ["DELETE", "DELETE", "DELETE"]


async def test_network_error_is_clear():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("sin red", request=request)

    with pytest.raises(R2UploadError, match="No se pudo conectar"):
        await _r2(handler)._put("a/b.webp", b"x")


async def test_uploads_do_not_freeze_other_requests():
    """Las versiones se arman en un hilo y se suben en paralelo: el resto de la API sigue."""

    async def slow(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.3)
        return httpx.Response(200)

    storage = _r2(slow)
    photo = _jpeg()
    ticks = 0

    async def other_requests():
        nonlocal ticks
        while True:
            await asyncio.sleep(0.01)
            ticks += 1

    other = asyncio.create_task(other_requests())
    started = time.monotonic()
    await asyncio.gather(*(storage.upload(photo, f"products/s/p_{n}") for n in range(3)))
    elapsed = time.monotonic() - started
    other.cancel()

    # 3 fotos × 3 archivos de 0,3 s cada uno: en paralelo, no 2,7 s en fila.
    assert elapsed < 1.5
    assert ticks >= 20


# --- Dónde está cada foto y a dónde va ---


class FakeStorage(IPhotoStorage):
    def __init__(self, name: str):
        self.name = name
        self.uploaded: list[str] = []
        self.deleted: list[str] = []

    async def upload(self, image_bytes: bytes, public_id: str) -> str:
        self.uploaded.append(public_id)
        if self.name == "r2":
            return f"{PUBLIC}/{public_id}/large.webp"
        return f"https://res.cloudinary.com/demo/image/upload/v1/{public_id}.jpg"

    async def delete(self, public_id: str) -> None:
        self.deleted.append(public_id)


@pytest.fixture
def r2_public(monkeypatch):
    monkeypatch.setattr(storages_module.settings, "R2_PUBLIC_URL", PUBLIC)


def test_locate_photo(r2_public):
    assert locate_photo("https://res.cloudinary.com/demo/image/upload/v1/products/s/p_1.jpg").provider == "cloudinary"
    r2 = locate_photo(f"{PUBLIC}/products/s/p_1/large.webp")
    assert (r2.provider, r2.public_id) == ("r2", "products/s/p_1")
    assert locate_photo(f"{PUBLIC}/products/s/p_1/otra.webp") is None
    assert locate_photo("https://otro.com/products/s/p_1/large.webp") is None
    assert locate_photo(None) is None
    assert r2_public_id(f"{PUBLIC}/large.webp") is None


@pytest.mark.parametrize(
    "path",
    [
        "products/s1/../s2/p_1",
        "products/s1/./p_1",
        "products/s1//p_1",
        "products/s1/%2e%2e/s2/p_1",
        "products/s1/p 1",
    ],
)
def test_hand_written_paths_never_reach_another_store(r2_public, path):
    assert locate_photo(f"{PUBLIC}/{path}/large.webp") is None


async def test_dot_dot_cannot_delete_another_stores_photo(r2_public):
    r2 = FakeStorage("r2")
    storages = PhotoStorages(FakeStorage("cloudinary"), r2)
    assert not await storages.delete_url(f"{PUBLIC}/products/s1/../s2/p_1/large.webp", owned_prefix="products/s1/")
    assert r2.deleted == []


def test_provider_for_falls_back_to_cloudinary_without_r2():
    with_r2 = PhotoStorages(FakeStorage("cloudinary"), FakeStorage("r2"), default="cloudinary")
    assert with_r2.provider_for(None) == "cloudinary"
    assert with_r2.provider_for("r2") == "r2"
    assert PhotoStorages(FakeStorage("cloudinary"), FakeStorage("r2"), default="r2").provider_for(None) == "r2"
    without_r2 = PhotoStorages(FakeStorage("cloudinary"), None, default="r2")
    assert without_r2.provider_for(None) == "cloudinary"
    assert without_r2.provider_for("r2") == "cloudinary"
    assert not without_r2.r2_enabled


async def test_delete_goes_where_the_photo_is_and_only_if_it_is_ours(r2_public):
    cloud, r2 = FakeStorage("cloudinary"), FakeStorage("r2")
    storages = PhotoStorages(cloud, r2, default="r2")

    assert await storages.delete_url("https://res.cloudinary.com/demo/image/upload/v1/products/s1/p_1.jpg", owned_prefix="products/s1/")
    assert await storages.delete_url(f"{PUBLIC}/products/s1/p_2/large.webp", owned_prefix="products/s1/")
    assert not await storages.delete_url(f"{PUBLIC}/products/OTRA/p_3/large.webp", owned_prefix="products/s1/")
    assert not await storages.delete_url("https://otro.com/x.jpg")
    assert cloud.deleted == ["products/s1/p_1"]
    assert r2.deleted == ["products/s1/p_2"]


async def test_an_r2_photo_is_kept_if_r2_was_turned_off(r2_public):
    cloud = FakeStorage("cloudinary")
    storages = PhotoStorages(cloud, None)
    assert not await storages.delete_url(f"{PUBLIC}/products/s1/p_2/large.webp")
    assert cloud.deleted == []


async def test_a_failing_delete_never_raises(r2_public):
    class Broken(FakeStorage):
        async def delete(self, public_id: str) -> None:
            raise RuntimeError("caído")

    storages = PhotoStorages(Broken("cloudinary"), None)
    assert not await storages.delete_url("https://res.cloudinary.com/demo/image/upload/v1/products/s1/p_1.jpg")
