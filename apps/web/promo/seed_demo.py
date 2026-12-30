"""Carga la tienda demo del video promocional ("Minimarket Doña Rosa") en el stack LOCAL.

Uso (con el stack de docker-compose.local.yml levantado):

    python3 apps/web/promo/seed_demo.py [--sales N] [--order]
    python3 apps/web/promo/seed_demo.py --profile farmacia [--sales N]   # un rubro de verticals.json

Lee las credenciales de demo-account.local.json, o demo-account-<rubro>.local.json con
--profile (no se versionan; las crea new_demo_account.py). Solo apunta a
localhost: no correr contra produccion.
"""

import json
import random
import sys
import urllib.error
import urllib.request
from datetime import date, timedelta
from pathlib import Path

API = "http://localhost:8001/api/v1"
HERE = Path(__file__).resolve().parent
VERTICALS = json.loads((HERE / "verticals.json").read_text(encoding="utf-8"))["verticals"]


def arg(name: str) -> str | None:
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else None


def account_path(profile: str | None) -> Path:
    return HERE / (f"demo-account-{profile}.local.json" if profile else "demo-account.local.json")


# nombre, categoria, precio, costo, stock, stock minimo, unidad, extra
PRODUCTS = [
    ("Arroz grano largo 1kg", "Abarrotes", "12.50", "10.00", 48, 10, "unidad", {}),
    ("Azúcar blanca 1kg", "Abarrotes", "7.00", "5.80", 60, 10, "unidad", {}),
    ("Aceite vegetal 900ml", "Abarrotes", "15.00", "12.50", 3, 8, "unidad", {}),
    ("Fideo tallarín 400g", "Abarrotes", "6.50", "5.00", 40, 10, "unidad", {}),
    ("Harina blanca 1kg", "Abarrotes", "8.00", "6.50", 25, 6, "unidad", {}),
    ("Café molido 250g", "Abarrotes", "22.00", "17.00", 14, 4, "unidad", {}),
    ("Leche entera 1 litro", "Lácteos", "7.50", "6.20", 36, 12, "unidad", {}),
    ("Yogur frutilla 1 litro", "Lácteos", "13.00", "10.50", 12, 4, "unidad", {"expires_in": 4}),
    ("Queso fresco 500g", "Lácteos", "25.00", "20.00", 10, 3, "unidad", {}),
    ("Mantequilla 200g", "Lácteos", "14.00", "11.00", 18, 4, "unidad", {}),
    ("Gaseosa cola 2 litros", "Bebidas", "12.00", "9.00", 30, 8, "unidad", {}),
    ("Agua sin gas 2 litros", "Bebidas", "7.00", "5.00", 42, 10, "unidad", {}),
    ("Jugo durazno 1 litro", "Bebidas", "10.00", "7.50", 20, 6, "unidad", {}),
    ("Pan marraqueta", "Panadería", "0.50", "0.35", 120, 30, "unidad", {}),
    ("Huevos maple x30", "Panadería", "30.00", "25.00", 9, 3, "unidad", {}),
    ("Galletas saladas", "Panadería", "3.00", "2.20", 50, 10, "unidad", {}),
    ("Detergente polvo 800g", "Limpieza", "18.00", "14.00", 16, 4, "unidad", {}),
    ("Papel higiénico x4", "Limpieza", "10.00", "7.50", 2, 6, "unidad", {}),
    ("Jabón tocador", "Limpieza", "4.50", "3.20", 35, 8, "unidad", {}),
    ("Lavandina 1 litro", "Limpieza", "6.00", "4.50", 22, 6, "unidad", {}),
]


def call(method: str, path: str, body=None, token: str | None = None):
    headers = {"content-type": "application/json"}
    if token:
        headers["authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(f"{API}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"{method} {path} -> {exc.code}: {exc.read().decode()}") from exc


def main() -> None:
    profile = arg("--profile")
    vertical = VERTICALS[profile] if profile else None
    products_spec = vertical["products"] if vertical else PRODUCTS
    sku_prefix = profile[:2].upper() if profile else "DR"
    account = json.loads(account_path(profile).read_text(encoding="utf-8"))
    login = call("POST", "/auth/login", {"email": account["email"], "password": account["password"]})
    token = login["access_token"]

    existing = call("GET", "/products?limit=100", token=token)
    # La API normaliza el nombre ("1 kg" queda "1 Kg"), asi que se reconoce por SKU.
    by_sku = {p["sku"]: p for p in existing.get("items", [])}

    created = []
    for index, (name, category, price, cost, stock, min_stock, unit, extra) in enumerate(products_spec, start=1):
        sku = f"{sku_prefix}-{index:03d}"
        if sku in by_sku:
            call("PATCH", f"/products/{by_sku[sku]['id']}", {"name": name}, token=token)
            continue
        body = {
            "name": name,
            "category": category,
            "price": price,
            "cost_price": cost,
            "stock": stock,
            "min_stock": min_stock,
            "unit": unit,
            "sku": sku,
            "qr_code": f"{sku_prefix}{index:05d}",
        }
        if "discount" in extra:
            body["discount_type"] = "percentage"
            body["discount_value"] = str(extra["discount"])
        if "expires_in" in extra:
            body["expires_on"] = (date.today() + timedelta(days=extra["expires_in"])).isoformat()
            body["alert_days"] = 7
        created.append(call("POST", "/products", body, token=token))
    print(f"productos creados: {len(created)} (ya existian {len(by_sku)})")

    store = vertical["store"] if vertical else {
        "address": "Calle Sagárnaga 214, La Paz",
        "slug": "minimarket-dona-rosa",
        "description": "Abarrotes, lácteos y bebidas de tu barrio. Arma tu pedido y pásalo a recoger.",
    }
    call(
        "PATCH",
        "/store",
        {
            "address": store["address"],
            "phone": "70000000",
            "storefront_enabled": True,
            "storefront_slug": store["slug"],
            "storefront_description": store["description"],
            "storefront_whatsapp": "59170000000",
        },
        token=token,
    )

    day = call("GET", "/store-day/current", token=token)
    if day.get("status") != "open":
        # Sin id: todavia no se abrio hoy. Con id: se cerro y se reabre.
        if day.get("id"):
            call("POST", "/store-day/reopen", {}, token=token)
        else:
            call("POST", "/store-day/open", {"opening_cash_amount": "200.00"}, token=token)

    if "--sales" in sys.argv:
        products = call("GET", "/products?limit=100", token=token)["items"]
        # Las ventas del dia antes de grabar: el inicio y el cierre muestran cifras reales.
        rng = random.Random(28)
        if vertical:
            # Los productos que el video toca quedan primeros en "Más vendidos" de Vender.
            featured = {name.lower() for name in vertical["app"]["taps"]}
            for product in [p for p in products if p["name"].lower() in featured and p["stock"] >= 10]:
                for _ in range(3):
                    item = {"product_id": product["id"], "quantity": rng.randint(1, 2)}
                    call("POST", "/sales", {"items": [item], "payment_method": "efectivo"}, token=token)
        popular = [p for p in products if p["stock"] > 15]
        methods = ["efectivo"] * 5 + ["qr"] * 3 + ["tarjeta"]
        for _ in range(int(sys.argv[sys.argv.index("--sales") + 1])):
            picks = rng.sample(popular, rng.randint(1, 4))
            items = [{"product_id": p["id"], "quantity": rng.randint(1, 3)} for p in picks]
            call("POST", "/sales", {"items": items, "payment_method": rng.choice(methods)}, token=token)
        print("ventas registradas")

    if "--order" in sys.argv and not vertical:
        # Un pedido del catalogo ya pendiente, como si un cliente hubiera escrito antes.
        public = call("GET", "/public/storefront/minimarket-dona-rosa/products?limit=100")
        by_name = {p["name"]: p["id"] for p in (public["items"] if isinstance(public, dict) else public)}
        order = {
            "customer_name": "Juan Quispe",
            "customer_phone": "+59171234567",
            "note": "Paso a las 6 de la tarde",
            "delivery_method": "pickup",
            "items": [
                {"product_id": by_name["Huevos Maple x30"], "quantity": 1},
                {"product_id": by_name["Leche Entera 1 Litro"], "quantity": 4},
            ],
        }
        call("POST", "/public/storefront/minimarket-dona-rosa/orders", order)
        print("pedido del catalogo creado")


if __name__ == "__main__":
    main()
