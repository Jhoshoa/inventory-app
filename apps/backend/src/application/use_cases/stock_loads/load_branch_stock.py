"""Fase 4c: cargar el stock de una sucursal desde una planilla `codigo,cantidad` (plan de
sucursales §14.11).

- Suma a lo que hay (mercadería que llegó del proveedor directo a esa sucursal); si sale de
  otra sucursal, es una transferencia.
- **Nunca crea productos**: un código que no existe es un error de esa fila.
- **Todo o nada**: con un solo error no se carga nada. Primero se revisa (vista previa) y
  se aplica con la misma lista; la API vuelve a revisar al aplicar.
- Se escribe en una transacción con el mismo `update_stock` de siempre (`stock_load`),
  bloqueando las filas en orden de `product_id` (`batch_update_stock`).
"""

from dataclasses import dataclass
from uuid import UUID

from src.domain.repositories.product_repository import IProductRepository

MAX_ROWS = 1000
MAX_QUANTITY = 100_000
CODE_MAX = 100
MOVEMENT = "stock_load"
REASON = "Carga por CSV"


@dataclass(frozen=True)
class LoadRow:
    line: int
    code: str
    quantity: int | None


@dataclass
class CheckedRow:
    line: int
    code: str
    quantity: int | None
    product_id: UUID | None = None
    product_name: str | None = None
    current: int | None = None
    error: str | None = None


@dataclass
class LoadResult:
    rows: list[CheckedRow]
    applied: bool

    @property
    def errors(self) -> int:
        return sum(1 for row in self.rows if row.error)

    @property
    def units(self) -> int:
        return sum(row.quantity or 0 for row in self.rows if not row.error)


class LoadBranchStockUseCase:
    def __init__(self, products: IProductRepository):
        self._products = products

    async def execute(self, store_id: UUID, branch_id: UUID, rows: list[LoadRow], *, apply: bool) -> LoadResult:
        checked = await self._check(store_id, branch_id, rows)
        if not apply or any(row.error for row in checked) or not checked:
            return LoadResult(rows=checked, applied=False)
        # Un producto por fila (los repetidos ya son error): una sola escritura por producto.
        await self._products.batch_update_stock(
            store_id,
            [(row.product_id, row.quantity, MOVEMENT, REASON, None, None) for row in checked],
            branch_id=branch_id,
        )
        return LoadResult(rows=checked, applied=True)

    async def _check(self, store_id: UUID, branch_id: UUID, rows: list[LoadRow]) -> list[CheckedRow]:
        checked = [CheckedRow(line=row.line, code=(row.code or "").strip(), quantity=row.quantity) for row in rows]
        codes = sorted({row.code for row in checked if row.code and len(row.code) <= CODE_MAX})
        found = await self._products.find_by_codes(store_id, codes)
        ids = sorted({matches[0][0] for matches in found.values() if len(matches) == 1}, key=str)
        current = await self._products.quantities_at(store_id, ids, branch_id=branch_id) if ids else {}
        seen: dict[UUID, int] = {}
        for row in checked:
            row.error = self._row_error(row, found, seen)
            if row.product_id is not None:
                row.current = current.get(row.product_id, 0)
        return checked

    @staticmethod
    def _row_error(row: CheckedRow, found, seen: dict[UUID, int]) -> str | None:
        if not row.code:
            return "Falta el código."
        if len(row.code) > CODE_MAX:
            return "El código es demasiado largo."
        if row.quantity is None:
            return "La cantidad tiene que ser un número entero."
        if row.quantity < 1 or row.quantity > MAX_QUANTITY:
            return f"La cantidad va de 1 a {MAX_QUANTITY}."
        matches = found.get(row.code, [])
        if not matches:
            return "No hay un producto con este código. Esta carga no crea productos."
        if len(matches) > 1:
            return "Este código es de más de un producto (SKU de uno y código de barras de otro)."
        product_id, name, active = matches[0]
        row.product_id, row.product_name = product_id, name
        if not active:
            return "Este producto está desactivado."
        if product_id in seen:
            return f"Este producto ya está en la fila {seen[product_id]}."
        seen[product_id] = row.line
        return None
