"""Conciliación del stock (plan de sucursales §8.1, paso 3).

Compara el stock viejo (`products.stock`/`min_stock`) con el de la Principal en
`product_stock`, y los lotes de cada sucursal con su stock. Mientras dure la escritura
doble todo debe dar 0. Si algo no cuadra **solo avisa** (log): no corrige, porque no se
sabe cuál de los dos números es el bueno; se revisa a mano.

`STOCK_READ_SOURCE=branch` solo se activa después de varios días con todo en 0.

SQL solo, sin modelos ni configuración: lo usan igual el trabajo diario
(`scheduler.py`), el ensayo con el backup (`scripts/rehearse_migration.py`) y una
revisión a mano en producción (`python -m scripts.reconcile_stock`).
"""

import json
import logging
from typing import Any

from sqlalchemy import text

logger = logging.getLogger(__name__)

SAMPLE_SIZE = 10

_PRIMARY = "JOIN branches b ON b.store_id = p.store_id AND b.is_primary"

# nombre → SQL que devuelve los product_id con el problema (se cuentan y se muestran unos pocos).
CHECKS: dict[str, str] = {
    # Producto sin su fila en la Principal: en "branch" se vería con stock 0.
    "missing_primary_row": (
        f"SELECT p.id FROM products p {_PRIMARY} "
        "LEFT JOIN product_stock ps ON ps.product_id = p.id AND ps.branch_id = b.id "
        "WHERE ps.product_id IS NULL"
    ),
    # Stock o mínimo distinto entre products y la Principal.
    "different_from_primary": (
        f"SELECT p.id FROM products p {_PRIMARY} "
        "JOIN product_stock ps ON ps.product_id = p.id AND ps.branch_id = b.id "
        "WHERE ps.quantity <> COALESCE(p.stock, 0) OR ps.min_stock <> COALESCE(p.min_stock, 1)"
    ),
    # Productos de un negocio sin Principal (imposible desde la 056).
    "store_without_primary": (
        "SELECT p.id FROM products p WHERE NOT EXISTS "
        "(SELECT 1 FROM branches b WHERE b.store_id = p.store_id AND b.is_primary)"
    ),
    # Fila de stock con el producto de otro negocio.
    "row_of_other_store": (
        "SELECT ps.product_id FROM product_stock ps JOIN products p ON p.id = ps.product_id "
        "WHERE p.store_id <> ps.store_id"
    ),
    # Regla de lotes por sucursal (§6.5): los lotes de una sucursal nunca suman más que su stock.
    "batches_over_branch_stock": (
        "SELECT lots.product_id FROM ("
        "  SELECT product_id, branch_id, SUM(quantity_remaining) AS remaining "
        "  FROM product_batches GROUP BY product_id, branch_id"
        ") lots LEFT JOIN product_stock ps ON ps.product_id = lots.product_id AND ps.branch_id = lots.branch_id "
        "WHERE lots.remaining > COALESCE(ps.quantity, 0)"
    ),
}


async def reconcile_stock(conn) -> dict[str, Any]:
    """Corre las revisiones con una conexión o sesión async. `problems` = 0 si todo cuadra."""
    report: dict[str, Any] = {"problems": 0, "checks": {}}
    for name, sql in CHECKS.items():
        ids = [str(row[0]) for row in (await conn.execute(text(sql))).all()]
        report["checks"][name] = {"count": len(ids), "sample": sorted(ids)[:SAMPLE_SIZE]}
        report["problems"] += len(ids)
    report["products"] = int((await conn.execute(text("SELECT COUNT(*) FROM products"))).scalar() or 0)
    return report


async def run_daily_reconciliation(session) -> int:
    """Trabajo del scheduler: deja una línea en el log y devuelve cuántos problemas hay."""
    report = await reconcile_stock(session)
    line = json.dumps({"event": "stock_reconciliation", **report}, sort_keys=True)
    if report["problems"]:
        logger.warning(line)
    else:
        logger.info(line)
    return report["problems"]
