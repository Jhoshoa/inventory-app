"""Búsqueda de productos sin acentos ni mayúsculas: "cafe" encuentra "Café" y "nandu"
encuentra "Ñandú", en la lista de productos, en Vender (`/products/pos`) y en el
catálogo público. Corre en SQLite (función `fold`) y en Postgres (`unaccent`)."""

import pytest


async def _create(client, **payload) -> str:
    response = await client.post("/api/v1/products", json={"price": "10.00", "stock": 5, **payload})
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def _names(client, path: str, q: str) -> set[str]:
    response = await client.get(path, params={"q": q})
    assert response.status_code == 200, response.text
    return {item["name"] for item in response.json()["items"]}


@pytest.fixture
async def products(client):
    await _create(client, name="Café Copacabana 250g", sku="CAF-001", qr_code="7751234000123")
    await _create(client, name="Huevo De Ñandú", sku="NAN-001", qr_code="QR-NAN000001")
    await _create(client, name="Pan de arroz", sku="PAN-001")
    return client


@pytest.mark.parametrize("path", ["/api/v1/products", "/api/v1/products/pos"])
@pytest.mark.parametrize(
    ("q", "expected"),
    [
        # Nombre: sin acento, con acento, mayúsculas y la ñ.
        ("cafe", {"Café Copacabana 250g"}),
        ("CAFÉ", {"Café Copacabana 250g"}),
        ("café", {"Café Copacabana 250g"}),
        ("nandu", {"Huevo De Ñandú"}),
        ("ÑANDÚ", {"Huevo De Ñandú"}),
        ("ñandu", {"Huevo De Ñandú"}),
        # SKU y código: mayúsculas y con un acento que el SKU no tiene.
        ("caf-001", {"Café Copacabana 250g"}),
        ("náN-001", {"Huevo De Ñandú"}),
        ("qr-nán", {"Huevo De Ñandú"}),
        ("7751234", {"Café Copacabana 250g"}),
        # Sigue sin traer lo que no coincide.
        ("cafetera", set()),
    ],
)
async def test_search_ignores_accents_and_case(products, path, q, expected):
    assert await _names(products, path, q) == expected


async def test_public_catalog_search_ignores_accents(products):
    response = await products.patch(
        "/api/v1/store", json={"storefront_slug": "tienda-cafe", "storefront_enabled": True}
    )
    assert response.status_code == 200, response.text

    path = "/api/v1/public/storefront/tienda-cafe/products"
    assert await _names(products, path, "cafe") == {"Café Copacabana 250g"}
    assert await _names(products, path, "NANDU") == {"Huevo De Ñandú"}
