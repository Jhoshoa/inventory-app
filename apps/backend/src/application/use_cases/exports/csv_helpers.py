import csv
from datetime import datetime, timedelta, timezone
from io import StringIO


def validate_export_range(from_date: datetime, to_date: datetime) -> None:
    if from_date > to_date:
        raise ValueError("La fecha inicial no puede ser mayor a la fecha final")
    # +1 h: en una zona con horario de verano, 90 dias de la tienda pueden durar una hora mas.
    if to_date - from_date > timedelta(days=90, hours=1):
        raise ValueError("El rango máximo es 90 días")


def default_from_to(from_date: datetime | None, to_date: datetime | None) -> tuple[datetime, datetime]:
    # +1s de margen: repos comparan con `created_at < end` (exclusivo, correcto
    # para limites de fecha explicitos). Sin este margen, un registro creado
    # justo antes de este calculo podia quedar excluido del export "hasta
    # ahora" en hosts donde datetime.now() tiene poca resolucion de reloj
    # (observado en Windows: la misma marca de tiempo en llamadas sucesivas).
    end = to_date or (datetime.now(timezone.utc) + timedelta(seconds=1))
    start = from_date or (end - timedelta(days=7))
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    validate_export_range(start, end)
    return start, end


BRANCH_COLUMN = "branch"


def with_branch_names(headers: list[str], rows: list[dict], names: dict | None) -> tuple[list[str], list[dict]]:
    """Fase 3d: en el CSV de todas las sucursales, una columna con el nombre de cada una.
    `names` None (una sucursal, como siempre) = sin columna."""
    if names is None:
        return headers, rows
    return [*headers, BRANCH_COLUMN], [{**row, BRANCH_COLUMN: names.get(row.get("branch_id"), "")} for row in rows]


def write_csv(headers: list[str], rows: list[dict]) -> str:
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=headers, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow(row)
    return output.getvalue()
