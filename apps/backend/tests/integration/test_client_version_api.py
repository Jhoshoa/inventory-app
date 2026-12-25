"""Versión mínima de la app móvil (plan móvil B1): 426 con mensaje para actualizar."""

from src.config.settings import settings

API = "/api/v1"
OLD_APP = {"X-Client-Platform": "android", "X-Client-Version": "0.9.0"}
CURRENT_APP = {"X-Client-Platform": "android", "X-Client-Version": "1.2.0"}


async def test_an_old_app_is_asked_to_update(client, monkeypatch):
    monkeypatch.setattr(settings, "MOBILE_MIN_VERSION", "1.0.0")

    response = await client.get(f"{API}/products", headers=OLD_APP)

    assert response.status_code == 426
    assert response.json() == {
        "error": "app_update_required",
        "detail": "Hay una versión nueva de la app. Actualízala desde la tienda para seguir usándola.",
        "min_version": "1.0.0",
    }


async def test_an_up_to_date_app_and_the_web_go_through(client, monkeypatch):
    monkeypatch.setattr(settings, "MOBILE_MIN_VERSION", "1.0.0")

    assert (await client.get(f"{API}/products", headers=CURRENT_APP)).status_code == 200
    assert (await client.get(f"{API}/products")).status_code == 200  # la web no manda cabeceras


async def test_without_a_minimum_nothing_is_blocked(client, monkeypatch):
    monkeypatch.setattr(settings, "MOBILE_MIN_VERSION", "")

    assert (await client.get(f"{API}/products", headers=OLD_APP)).status_code == 200


async def test_health_is_never_blocked(client, monkeypatch):
    monkeypatch.setattr(settings, "MOBILE_MIN_VERSION", "9.0.0")

    assert (await client.get("/health/live", headers=OLD_APP)).status_code == 200
