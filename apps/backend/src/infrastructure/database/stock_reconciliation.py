"""Conciliación del stock (plan de sucursales §8.1, paso 3).

Compara el stock viejo (`products.stock`/`min_stock`) con el de la Principal en
`product_stock`, y los lotes de cada sucursal con su stock. Mientras dure la escritura
doble todo debe dar 0. Si algo no cuadra **solo avisa** (log): no corrige, porque no se
sabe cuál de los dos números es el bueno; se revisa a mano.

Desde la Fase 6a la app escribe solo `product_stock` y el trigger de la 067 copia la
Principal de vuelta a `products`: sigue debiendo dar 0. En la 6c, cuando se borre
`products.stock`, esta revisión deja de comparar los dos lados y queda solo la de lotes.

SQL solo, sin modelos ni configuración: lo usan igual el trabajo diario
(`scheduler.py`), el ensayo con el backup (`scripts/rehearse_migration.py`) y una
revisión a mano en producción (`python -m scripts.reconcile_stock`).
"""

from typing import Any

from src.infrastructure.database.reconciliation import log_report, run_checks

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
    return await run_checks(conn, CHECKS, "SELECT COUNT(*) FROM products", "products")


async def run_daily_reconciliation(session) -> int:
    """Trabajo del scheduler: deja una línea en el log y devuelve cuántos problemas hay."""
    return log_report("stock_reconciliation", await reconcile_stock(session))
