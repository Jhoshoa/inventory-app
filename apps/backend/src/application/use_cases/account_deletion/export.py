"""La exportación antes de borrar (fase B2): un ZIP con lo de cada tienda que se borra.

Por tienda: productos, ventas, movimientos de caja y de stock, en CSV (los mismos de
Reportes → Descargas). Las descargas de la web van de a 90 días; aquí se recorre toda la
historia en tramos de 90 días y se juntan en un solo archivo por tipo. Más `cuenta.json`
con la persona y sus tiendas.
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from datetime import UTC, datetime, timedelta
from uuid import UUID

from src.application.use_cases.account_deletion.service import StoreImpact
from src.domain.entities.account_deletion import AccountDeletionRequest

WINDOW = timedelta(days=89)


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "tienda"


async def _all_history(export, store_id: UUID, since: datetime, until: datetime) -> str:
    """Corre una descarga de 90 días tramo por tramo y junta las filas bajo un encabezado."""
    header: str | None = None
    lines: list[str] = []
    start = since
    while start < until:
        end = min(start + WINDOW, until)
        text = await export(store_id, start, end)
        rows = text.splitlines()
        if rows:
            header = header or rows[0]
            lines.extend(rows[1:])
        start = end
    return "\n".join([header or "", *lines]) + "\n"


async def build_account_export(
    *,
    request: AccountDeletionRequest,
    full_name: str | None,
    impact: list[StoreImpact],
    store_created_at,
    products,
    sales,
    cash_movements,
    stock_movements,
    now: datetime | None = None,
) -> bytes:
    """`store_created_at(store_id)` da desde cuándo hay datos; los demás son los casos de uso
    de descarga (`ExportProductsCsvUseCase`, ...)."""
    now = now or datetime.now(UTC)
    until = now + timedelta(seconds=1)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        account = {
            "exportado": now.isoformat(),
            "correo": request.user_email,
            "nombre": full_name,
            "pedido_borrado": {
                "id": str(request.id),
                "pedido": request.requested_at.isoformat(),
                "se_puede_borrar_desde": request.scheduled_for.isoformat(),
                "desde": request.source,
                "motivo": request.reason,
            },
            "tiendas": [
                {"id": str(s.store_id), "nombre": s.name, "rol": s.role, "se_borra": s.deleted} for s in impact
            ],
        }
        archive.writestr("cuenta.json", json.dumps(account, ensure_ascii=False, indent=2))
        used: set[str] = set()
        for store in (s for s in impact if s.deleted):
            folder = _slug(store.name)
            if folder in used:
                folder = f"{folder}-{store.store_id.hex[:6]}"
            used.add(folder)
            since = await store_created_at(store.store_id) or (now - timedelta(days=365 * 5))
            if since.tzinfo is None:
                since = since.replace(tzinfo=UTC)
            archive.writestr(f"{folder}/productos.csv", await products(store.store_id))
            archive.writestr(f"{folder}/ventas.csv", await _all_history(sales, store.store_id, since, until))
            archive.writestr(f"{folder}/caja.csv", await _all_history(cash_movements, store.store_id, since, until))
            archive.writestr(f"{folder}/stock.csv", await _all_history(stock_movements, store.store_id, since, until))
    return buffer.getvalue()
