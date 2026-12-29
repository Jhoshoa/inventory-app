"""Fotos por tienda en Cloudinary o R2: a dónde van las nuevas y dónde se borran las viejas."""

from uuid import UUID

import pytest
from sqlalchemy import select, update

from src.application.ports.photo_storage import IPhotoStorage
from src.infrastructure.database.models import StoreModel
from src.infrastructure.services import photo_storages as storages_module
from src.infrastructure.services.photo_storages import PhotoStorages
from src.main import app
from src.presentation import dependencies
from tests.people import person

PUBLIC = "https://fotos.ejemplo.test"
_PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
STORE = dependencies.DEV_STORE_ID
TEAM_STORE = UUID(int=9100)
ADMIN, BILLING = UUID(int=9101), UUID(int=9102)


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
def fakes(monkeypatch):
    monkeypatch.setattr(storages_module.settings, "R2_PUBLIC_URL", PUBLIC)
    monkeypatch.setattr(storages_module.settings, "PHOTO_PROVIDER_DEFAULT", "cloudinary")
    cloud, r2 = FakeStorage("cloudinary"), FakeStorage("r2")
    state = {"r2": r2}
    app.dependency_overrides[dependencies.get_photo_storages] = lambda: PhotoStorages(cloud, state["r2"])
    yield cloud, r2, state
    app.dependency_overrides.pop(dependencies.get_photo_storages, None)


async def _set_provider(db_session, provider):
    await db_session.execute(update(StoreModel).where(StoreModel.id == STORE).values(photo_provider=provider))
    await db_session.commit()


async def _product(client) -> str:
    return (await client.post("/api/v1/products", json={"name": "Yerba", "price": "10.00", "stock": 3})).json()["id"]


async def _upload(client, product_id):
    return await client.post(f"/api/v1/products/{product_id}/photo", files={"file": ("a.png", _PNG, "image/png")})


async def test_without_a_choice_photos_go_to_the_default(client, fakes):
    cloud, r2, _ = fakes
    response = await _upload(client, await _product(client))
    assert response.status_code == 200
    assert response.json()["photo_url"].startswith("https://res.cloudinary.com/")
    assert len(cloud.uploaded) == 1 and r2.uploaded == []


async def test_default_r2_sends_new_stores_to_r2(client, fakes, monkeypatch):
    cloud, r2, _ = fakes
    monkeypatch.setattr(storages_module.settings, "PHOTO_PROVIDER_DEFAULT", "r2")
    response = await _upload(client, await _product(client))
    assert response.json()["photo_url"].startswith(f"{PUBLIC}/products/{STORE}/")
    assert response.json()["photo_url"].endswith("/large.webp")
    assert cloud.uploaded == [] and len(r2.uploaded) == 1


async def test_a_store_pinned_to_cloudinary_stays_there_even_with_default_r2(client, fakes, db_session, monkeypatch):
    cloud, r2, _ = fakes
    monkeypatch.setattr(storages_module.settings, "PHOTO_PROVIDER_DEFAULT", "r2")
    await _set_provider(db_session, "cloudinary")
    await _upload(client, await _product(client))
    assert len(cloud.uploaded) == 1 and r2.uploaded == []


async def test_switching_to_r2_moves_new_photos_and_deletes_the_old_one_where_it_was(client, fakes, db_session):
    cloud, r2, _ = fakes
    product_id = await _product(client)
    first = (await _upload(client, product_id)).json()["photo_url"]
    assert first.startswith("https://res.cloudinary.com/")

    await _set_provider(db_session, "r2")
    second = await _upload(client, product_id)
    assert second.status_code == 200
    assert second.json()["photo_url"].startswith(PUBLIC)
    assert cloud.deleted == [cloud.uploaded[0]]
    assert r2.deleted == []

    removed = await client.delete(f"/api/v1/products/{product_id}/photo")
    assert removed.json()["photo_url"] is None
    assert r2.deleted == [r2.uploaded[0]]


async def test_r2_chosen_but_not_configured_falls_back_to_cloudinary(client, fakes, db_session):
    cloud, _, state = fakes
    state["r2"] = None
    await _set_provider(db_session, "r2")
    response = await _upload(client, await _product(client))
    assert response.status_code == 200
    assert len(cloud.uploaded) == 1


async def test_store_images_follow_the_store_choice(client, fakes, db_session):
    cloud, r2, _ = fakes
    await _set_provider(db_session, "r2")
    logo = await client.post("/api/v1/store/storefront-logo", files={"file": ("logo.png", _PNG, "image/png")})
    assert logo.status_code == 200, logo.text
    assert logo.json()["storefront_logo_url"].startswith(f"{PUBLIC}/stores/{STORE}/storefront-logo_")
    again = await client.post("/api/v1/store/storefront-logo", files={"file": ("logo.png", _PNG, "image/png")})
    assert again.status_code == 200
    assert r2.deleted == [r2.uploaded[0]]
    assert cloud.uploaded == []


async def test_public_catalog_shows_r2_images_but_not_foreign_ones(client, fakes, db_session):
    await client.patch("/api/v1/store", json={"storefront_slug": "tienda-r2", "storefront_enabled": True})
    await db_session.execute(
        update(StoreModel)
        .where(StoreModel.id == STORE)
        .values(storefront_logo_url=f"{PUBLIC}/stores/{STORE}/storefront-logo_1/large.webp", storefront_banner_url="https://otro.com/b.jpg")
    )
    await db_session.commit()
    body = (await client.get("/api/v1/public/storefront/tienda-r2")).json()
    assert body["logo_url"] == f"{PUBLIC}/stores/{STORE}/storefront-logo_1/large.webp"
    assert body["banner_url"] is None


# --- Plataforma: elegir dónde van las fotos de una tienda ---


@pytest.fixture
async def platform(db_session, fakes):
    db_session.add(StoreModel(id=TEAM_STORE, name="Equipo"))
    await db_session.flush()
    for user_id, email, role in [(ADMIN, "jefa@platform.dev", "admin"), (BILLING, "cobros@platform.dev", "billing")]:
        db_session.add_all(person(id=user_id, email=email, role="owner", store_id=TEAM_STORE, is_active=True, platform_role=role))
    await db_session.commit()
    who = {"id": ADMIN, "email": "jefa@platform.dev"}

    async def current():
        return {"id": who["id"], "email": who["email"], "store_id": TEAM_STORE}

    app.dependency_overrides[dependencies.get_current_user] = current
    yield who
    app.dependency_overrides.pop(dependencies.get_current_user, None)


async def test_platform_reads_and_changes_the_photo_provider(client, platform, db_session):
    url = f"/api/v1/platform/stores/{STORE}/photo-provider"
    before = (await client.get(url)).json()
    assert before == {"chosen": None, "effective": "cloudinary", "default": "cloudinary", "r2_enabled": True}

    changed = await client.put(url, json={"provider": "r2", "reason": "Tienda nueva grande"})
    assert changed.status_code == 200, changed.text
    assert changed.json()["chosen"] == "r2" and changed.json()["effective"] == "r2"
    stored = (await db_session.execute(select(StoreModel.photo_provider).where(StoreModel.id == STORE))).scalar_one()
    assert stored == "r2"

    back = await client.put(url, json={"provider": "default", "reason": "Volver al valor general"})
    assert back.json()["chosen"] is None

    log = (await client.get("/api/v1/platform/audit", params={"store_id": str(STORE)})).json()
    actions = [entry["action"] for entry in log.get("items", [])]
    assert actions.count("store.photo_provider_changed") == 2


async def test_platform_cannot_choose_r2_if_it_is_not_configured(client, platform, fakes):
    _, _, state = fakes
    state["r2"] = None
    response = await client.put(f"/api/v1/platform/stores/{STORE}/photo-provider", json={"provider": "r2", "reason": "Probar"})
    assert response.status_code == 400
    assert "R2 no está configurado" in response.json()["detail"]


async def test_billing_role_can_read_but_not_change(client, platform):
    platform.update(id=BILLING, email="cobros@platform.dev")
    url = f"/api/v1/platform/stores/{STORE}/photo-provider"
    assert (await client.get(url)).status_code == 200
    assert (await client.put(url, json={"provider": "r2", "reason": "No debería"})).status_code == 403


async def test_unknown_store_is_404(client, platform):
    response = await client.get(f"/api/v1/platform/stores/{UUID(int=1)}/photo-provider")
    assert response.status_code == 404
