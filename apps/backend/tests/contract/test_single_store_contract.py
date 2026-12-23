"""Contrato de la API para un negocio de 1 sucursal (plan de sucursales §9, Fase 0).

Recorre un día completo de una tienda (categoría, producto, stock, caja, venta, venta sin
conexión, anulación, cierre, descargas) y compara cada respuesta con la foto guardada en
snapshots/. Regla: una respuesta puede GANAR campos, nunca perderlos ni cambiarlos.

Si un cambio es intencional (nunca en las fases de sucursales), regenerar con
UPDATE_CONTRACT_SNAPSHOTS=1 y explicarlo en el PR.
"""

import csv
import io
import json
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

SNAPSHOTS = Path(__file__).parent / "snapshots"
UPDATE = os.getenv("UPDATE_CONTRACT_SNAPSHOTS") == "1"

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
_DATETIME = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# Valores que dependen del día en que corre el test (no del contrato).
_VOLATILE_KEYS = {"request_id", "server_time", "days_until_trial_ends", "trial_days_remaining", "days_left",
                  "business_date", "date", "label"}


def normalize(value, key=None):
    if isinstance(value, dict):
        return {k: normalize(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [normalize(v) for v in value]
    if key in _VOLATILE_KEYS and value is not None:
        return f"<{key}>"
    if isinstance(value, str):
        if _UUID.match(value):
            return "<uuid>"
        if _DATETIME.match(value):
            return "<datetime>"
        if _DATE.match(value):
            return "<date>"
    return value


def assert_keeps_contract(expected, actual, path="$"):
    """Todo lo que había sigue igual; lo nuevo (campos extra) se permite."""
    if isinstance(expected, dict):
        assert isinstance(actual, dict), f"{path}: era un objeto, ahora {type(actual).__name__}"
        for key, value in expected.items():
            assert key in actual, f"{path}.{key}: el campo desapareció"
            assert_keeps_contract(value, actual[key], f"{path}.{key}")
    elif isinstance(expected, list):
        assert isinstance(actual, list), f"{path}: era una lista, ahora {type(actual).__name__}"
        assert len(actual) == len(expected), f"{path}: tenía {len(expected)} elementos, ahora {len(actual)}"
        for i, (e, a) in enumerate(zip(expected, actual, strict=True)):
            assert_keeps_contract(e, a, f"{path}[{i}]")
    else:
        assert actual == expected, f"{path}: era {expected!r}, ahora {actual!r}"


class Recorder:
    def __init__(self, name):
        self.file = SNAPSHOTS / f"{name}.json"
        self.recorded: dict = {}
        self.expected = None if UPDATE else json.loads(self.file.read_text(encoding="utf-8"))

    def check(self, step, response, *, csv_body=False):
        if csv_body:
            rows = list(csv.reader(io.StringIO(response.text.lstrip("\ufeff"))))
            body = {"columns": rows[0] if rows else [], "rows": normalize(rows[1:])}
        else:
            body = normalize(response.json()) if response.content else None
        entry = {"status": response.status_code, "body": body}
        self.recorded[step] = entry
        if self.expected is not None:
            assert step in self.expected, f"paso nuevo sin foto: {step}"
            want = self.expected[step]
            assert entry["status"] == want["status"], f"{step}: estado {want['status']} → {entry['status']}"
            if csv_body:
                cols, want_cols = body["columns"], want["body"]["columns"]
                # Columnas: las de antes siguen, en el mismo orden; las nuevas van al final.
                assert cols[: len(want_cols)] == want_cols, f"{step}: columnas {want_cols} → {cols}"
                assert len(body["rows"]) == len(want["body"]["rows"]), f"{step}: cantidad de filas"
                for got, exp in zip(body["rows"], want["body"]["rows"], strict=True):
                    assert got[: len(exp)] == exp, f"{step}: fila {exp} → {got}"
            else:
                assert_keeps_contract(want["body"], body, step)
        return response

    def save(self):
        if UPDATE:
            SNAPSHOTS.mkdir(exist_ok=True)
            self.file.write_text(json.dumps(self.recorded, ensure_ascii=False, indent=1, sort_keys=True) + "\n",
                                 encoding="utf-8")


async def test_one_day_of_a_single_store_business_keeps_its_contract(client):
    rec = Recorder("single_store_day")
    api = "/api/v1"

    rec.check("store.get", await client.get(f"{api}/store"))
    rec.check("auth.me", await client.get(f"{api}/auth/me"))

    category = rec.check("category.create", await client.post(f"{api}/product-categories",
                                                              json={"name": "Bebidas", "sku_prefix": "BEB"})).json()
    product = rec.check("product.create", await client.post(f"{api}/products", json={
        "name": "Agua 2 L", "price": "8.00", "stock": 10, "category_id": category["id"], "unit": "unidad",
        "min_stock": 2, "cost_price": "5.00", "qr_code": "AGUA-2L",
    })).json()
    other = rec.check("product.create_second", await client.post(f"{api}/products", json={
        "name": "Pan", "price": "1.00", "stock": 50, "qr_code": "PAN-1",
    })).json()
    rec.check("product.list", await client.get(f"{api}/products"))
    rec.check("product.get", await client.get(f"{api}/products/{product['id']}"))
    rec.check("product.qr", await client.get(f"{api}/products/qr/AGUA-2L"))
    rec.check("product.stock_add", await client.patch(f"{api}/products/{product['id']}/stock",
                                                      json={"quantity": 5, "reason": "Compra"}))
    rec.check("product.stock_movements", await client.get(f"{api}/products/{product['id']}/stock-movements"))
    rec.check("product.low_stock", await client.get(f"{api}/products/low-stock"))

    rec.check("store_day.open", await client.post(f"{api}/store-day/open"))
    rec.check("store_day.current", await client.get(f"{api}/store-day/current"))
    rec.check("cash.create", await client.post(f"{api}/cash-movements",
                                               json={"movement_type": "cash_in", "amount": "50.00", "note": "Cambio"}))
    rec.check("cash.list", await client.get(f"{api}/cash-movements"))

    sale = rec.check("sale.create", await client.post(f"{api}/sales", json={
        "items": [{"product_id": product["id"], "quantity": 2}, {"product_id": other["id"], "quantity": 3}],
        "payment_method": "efectivo",
    })).json()
    rec.check("sale.get", await client.get(f"{api}/sales/{sale['id']}"))

    offline_sale_id = str(uuid4())
    rec.check("sync.push_sale", await client.post(f"{api}/sync/push", json={
        "device_id": "device-contract",
        "changes": [{
            "client_change_id": offline_sale_id, "entity": "sale", "operation": "create",
            "entity_id": offline_sale_id, "client_created_at": datetime.now(UTC).isoformat(),
            "payload": {"payment_method": "efectivo", "customer_name": None, "created_at": datetime.now(UTC).isoformat(),
                        "items": [{"product_id": other["id"], "quantity": 1}]},
        }],
    }))
    rec.check("sync.pull", await client.post(f"{api}/sync/pull",
                                             json={"device_id": "device-contract", "since": "1970-01-01T00:00:00Z"}))
    rec.check("sale.list", await client.get(f"{api}/sales"))
    rec.check("sale.void", await client.post(f"{api}/sales/{sale['id']}/void", json={"reason": "Error de cobro"}))
    rec.check("stock_movements.list", await client.get(f"{api}/stock-movements"))
    rec.check("dashboard.summary", await client.get(f"{api}/dashboard/summary"))
    rec.check("store_day.closing_preview", await client.get(f"{api}/store-day/current/closing-preview"))
    rec.check("store_day.close", await client.post(f"{api}/store-day/close", json={"counted_cash_amount": "51.00"}))
    rec.check("store_day.reports", await client.get(f"{api}/store-day/reports"))

    csv_file = "name,price,stock,category,unit,min_stock\nArroz 1 kg,9.50,20,Bebidas,unidad,3\nSin precio,,5,,,\n"
    rec.check("import.csv", await client.post(f"{api}/products/import",
                                              files={"file": ("productos.csv", csv_file, "text/csv")}))
    ok_file = "name,price,stock,category,unit,min_stock\nArroz 1 kg,9.50,20,Bebidas,unidad,3\n"
    rec.check("import.csv_ok", await client.post(f"{api}/products/import",
                                                 files={"file": ("productos.csv", ok_file, "text/csv")}))
    rec.check("import.jobs", await client.get(f"{api}/products/import"))

    rec.check("export.products", await client.get(f"{api}/exports/products.csv"), csv_body=True)
    rec.check("export.sales", await client.get(f"{api}/exports/sales.csv"), csv_body=True)
    rec.check("export.stock_movements", await client.get(f"{api}/exports/stock-movements.csv"), csv_body=True)
    rec.check("export.cash_movements", await client.get(f"{api}/exports/cash-movements.csv"), csv_body=True)
    rec.save()


def test_contract_allows_new_fields_but_not_lost_or_changed_ones():
    import pytest

    before = {"id": "<uuid>", "stock": 10, "items": [{"qty": 1}]}
    assert_keeps_contract(before, {**before, "branch_id": "<uuid>"})
    with pytest.raises(AssertionError, match="desapareció"):
        assert_keeps_contract(before, {"id": "<uuid>", "items": [{"qty": 1}]})
    with pytest.raises(AssertionError, match="era 10"):
        assert_keeps_contract(before, {**before, "stock": 9})
    with pytest.raises(AssertionError, match="elementos"):
        assert_keeps_contract(before, {**before, "items": []})


def test_normalize_hides_ids_and_dates_only():
    assert normalize({"id": "3f0b1a6e-1111-4222-8333-944455556666", "at": "2026-12-22T10:00:00+00:00",
                      "day": "2026-12-22", "price": "8.00"}) == {
        "id": "<uuid>", "at": "<datetime>", "day": "<date>", "price": "8.00"}
