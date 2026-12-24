"""Fase 4c: cargar el stock de una sucursal desde una planilla `codigo,cantidad` (plan de
sucursales §14.11).

- Suma a lo que hay (mercadería que llegó del proveedor directo a esa sucursal); si sale de
  otra sucursal, es una transferencia.
- **Nunca crea productos**: un código que no existe es un error de esa fila.
- **Todo o nada**: con un solo error no se carga nada. Primero se revisa (vista previa) y
  se aplica con la misma lista; la API vuelve a revisar al aplicar.
- Se escribe en una transacción con el mismo `update_stock` de siempre (`stock_load`),
  bloqueando las filas en orden de `product_id` (`batch_update_stock`).
- **Una sola vez por revisión** (migración 062): la vista previa da una clave (`load_key`)
  y la carga la manda. Si la misma clave llega dos veces (se cortó la conexión y se volvió
  a tocar "Sumar", o dos toques a la par), la segunda no suma: responde lo que ya se cargó.
- **Aviso de archivo repetido**: si el mismo contenido (los mismos productos y cantidades)
  ya se cargó en la sucursal en los últimos `REPEAT_DAYS` días, no se carga hasta que se
  confirme (`confirm_repeat`), porque a veces repetir es a propósito (el pedido de cada
  semana).
"""

import hashlib
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from src.application.exceptions import ConflictError
from src.domain.repositories.product_repository import IProductRepository
from src.domain.repositories.stock_load_repository import IStockLoadRepository, StockLoadRecord

MAX_ROWS = 1000
MAX_QUANTITY = 100_000
CODE_MAX = 100
MOVEMENT = "stock_load"
REASON = "Carga por CSV"
REPEAT_DAYS = 7
OTHER_LOAD = "Esta revisión es de otro archivo o de otra sucursal. Vuelve a elegir el archivo."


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
    # La clave para cargar esta revisión (solo sin errores).
    load_key: UUID | None = None
    # Esta clave ya se había cargado: no se sumó otra vez.
    already_applied: bool = False
    # El mismo contenido ya se cargó hace poco en esta sucursal.
    repeat: StockLoadRecord | None = None

    @property
    def errors(self) -> int:
        return sum(1 for row in self.rows if row.error)

    @property
    def units(self) -> int:
        return sum(row.quantity or 0 for row in self.rows if not row.error)


class LoadBranchStockUseCase:
    def __init__(self, products: IProductRepository, loads: IStockLoadRepository):
        self._products = products
        self._loads = loads

    async def execute(
        self,
        store_id: UUID,
        branch_id: UUID,
        rows: list[LoadRow],
        *,
        apply: bool,
        load_key: UUID | None = None,
        confirm_repeat: bool = False,
        user_id: UUID | None = None,
    ) -> LoadResult:
        checked = await self._check(store_id, branch_id, rows)
        if any(row.error for row in checked) or not checked:
            return LoadResult(rows=checked, applied=False)
        content_hash = _content_hash(checked)

        if load_key is not None:
            done = await self._already(load_key, store_id, branch_id, content_hash)
            if done is not None:
                return LoadResult(rows=checked, applied=False, load_key=load_key, already_applied=True)

        now = datetime.now(UTC)
        key = load_key or uuid4()
        repeat = await self._loads.last_same(store_id, branch_id, content_hash, now - timedelta(days=REPEAT_DAYS))
        result = LoadResult(rows=checked, applied=False, load_key=key, repeat=repeat)
        if not apply or (repeat is not None and not confirm_repeat):
            return result

        units = sum(row.quantity or 0 for row in checked)
        record = StockLoadRecord(key, store_id, branch_id, content_hash, len(checked), units, now)
        # Primero la clave, en la misma transacción que el stock: si otra petición con la
        # misma clave va a la par, esta espera a que termine y no suma.
        if not await self._loads.claim(record, user_id):
            await self._already(key, store_id, branch_id, content_hash)
            return LoadResult(rows=checked, applied=False, load_key=key, already_applied=True)
        # Un producto por fila (los repetidos ya son error): una sola escritura por producto.
        await self._products.batch_update_stock(
            store_id,
            [(row.product_id, row.quantity, MOVEMENT, REASON, None, None) for row in checked],
            branch_id=branch_id,
        )
        result.applied = True
        return result

    async def _already(self, key: UUID, store_id: UUID, branch_id: UUID, content_hash: str) -> StockLoadRecord | None:
        done = await self._loads.get(key)
        if done is None:
            return None
        if (done.store_id, done.branch_id, done.content_hash) != (store_id, branch_id, content_hash):
            raise ConflictError(OTHER_LOAD)
        return done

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


def _content_hash(rows: list[CheckedRow]) -> str:
    """Los mismos productos y cantidades dan la misma huella, sin importar el orden de las
    filas ni si se escribió el SKU o el código de barras."""
    pairs = sorted(f"{row.product_id}:{row.quantity}" for row in rows)
    return hashlib.sha256("\n".join(pairs).encode()).hexdigest()
