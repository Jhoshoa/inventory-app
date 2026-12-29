import asyncio
import time

import cloudinary.utils
import httpx
import pytest

from src.config.settings import settings
from src.infrastructure.services.cloudinary.photo_storage import CloudinaryPhotoStorage, CloudinaryUploadError

SECRET = "super-secreto-de-prueba"


@pytest.fixture(autouse=True)
def _cloudinary_keys(monkeypatch):
    monkeypatch.setattr(settings, "CLOUDINARY_CLOUD_NAME", "demo-cloud")
    monkeypatch.setattr(settings, "CLOUDINARY_API_KEY", "clave-publica")
    monkeypatch.setattr(settings, "CLOUDINARY_API_SECRET", SECRET)


def _storage(handler) -> CloudinaryPhotoStorage:
    return CloudinaryPhotoStorage(client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))


def _form_fields(request: httpx.Request) -> dict[str, str]:
    """Los campos de texto del multipart (sin el archivo)."""
    body = request.read().decode("latin-1")
    fields: dict[str, str] = {}
    for part in body.split("--" + request.headers["content-type"].split("boundary=")[1]):
        if 'name="' in part and "filename=" not in part:
            name = part.split('name="')[1].split('"')[0]
            fields[name] = part.split("\r\n\r\n", 1)[1].rsplit("\r\n", 1)[0]
    return fields


async def test_upload_signs_like_the_sdk_and_returns_the_url():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"secure_url": "https://res.cloudinary.com/x/image/upload/v1/products/s/p_1.jpg"})

    url = await _storage(handler).upload(b"bytes-de-la-foto", "products/s/p_1")

    assert url == "https://res.cloudinary.com/x/image/upload/v1/products/s/p_1.jpg"
    request = seen[0]
    assert request.method == "POST"
    assert str(request.url) == "https://api.cloudinary.com/v1_1/demo-cloud/image/upload"
    fields = _form_fields(request)
    assert fields["public_id"] == "products/s/p_1"
    assert fields["transformation"] == "f_auto,q_auto:good,w_800"
    assert fields["api_key"] == "clave-publica"
    assert "timestamp" in fields
    # La firma es la del SDK sobre los mismos parámetros (sin api_key, signature ni file).
    signed = {key: value for key, value in fields.items() if key not in {"api_key", "signature"}}
    assert fields["signature"] == cloudinary.utils.api_sign_request(signed, SECRET)
    # Nunca se manda el secreto.
    assert SECRET not in request.read().decode("latin-1")
    assert b"bytes-de-la-foto" in request.read()


async def test_delete_calls_destroy():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"result": "ok"})

    await _storage(handler).delete("products/s/p_1")

    assert str(seen[0].url).endswith("/image/destroy")
    assert b"public_id=products%2Fs%2Fp_1" in seen[0].read()


async def test_cloudinary_error_becomes_a_clear_error_without_secrets():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"error": {"message": "Invalid image file"}})

    with pytest.raises(CloudinaryUploadError) as error:
        await _storage(handler).upload(b"x", "products/s/p_1")
    assert "Invalid image file" in str(error.value)
    assert SECRET not in str(error.value)


async def test_network_error_becomes_a_clear_error():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timeout", request=request)

    with pytest.raises(CloudinaryUploadError, match="No se pudo conectar"):
        await _storage(handler).upload(b"x", "products/s/p_1")


async def test_a_slow_upload_does_not_freeze_other_requests():
    """
    La razón del cambio: con el SDK de Cloudinary la subida bloqueaba al worker y nadie más
    era atendido. Ahora, mientras una subida tarda 0,5 s, otras tareas siguen corriendo.
    """

    async def slow_handler(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.5)
        return httpx.Response(200, json={"secure_url": "https://res.cloudinary.com/x/image/upload/v1/a.jpg"})

    storage = _storage(slow_handler)
    ticks = 0

    async def other_requests():
        nonlocal ticks
        while True:
            await asyncio.sleep(0.01)
            ticks += 1

    other = asyncio.create_task(other_requests())
    started = time.monotonic()
    # Tres subidas a la vez: en paralelo, no una detrás de otra.
    await asyncio.gather(*(storage.upload(b"x", f"products/s/p_{n}") for n in range(3)))
    elapsed = time.monotonic() - started
    other.cancel()

    assert elapsed < 1.0
    assert ticks >= 20
