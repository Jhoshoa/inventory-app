"""Revisiones de la escritura doble (plan de sucursales §8.1, paso 3): stock y membresías.

Cada revisión es un SELECT que devuelve los ids con el problema; se cuentan y se muestran
unos pocos (ids, nunca nombres ni correos). Solo SQL, sin modelos ni configuración: lo
usan igual el trabajo diario, el ensayo de migraciones y la revisión a mano.
"""

import json
import logging
from typing import Any

from sqlalchemy import text

logger = logging.getLogger(__name__)

SAMPLE_SIZE = 10


async def run_checks(conn, checks: dict[str, str], total_sql: str, total_name: str) -> dict[str, Any]:
    """Corre las revisiones con una conexión o sesión async. `problems` = 0 si todo cuadra."""
    report: dict[str, Any] = {"problems": 0, "checks": {}}
    for name, sql in checks.items():
        ids = [str(row[0]) for row in (await conn.execute(text(sql))).all()]
        report["checks"][name] = {"count": len(ids), "sample": sorted(ids)[:SAMPLE_SIZE]}
        report["problems"] += len(ids)
    report[total_name] = int((await conn.execute(text(total_sql))).scalar() or 0)
    return report


def log_report(event: str, report: dict[str, Any]) -> int:
    """Una línea JSON en el log (warning si algo no cuadra). Devuelve cuántos problemas hay."""
    line = json.dumps({"event": event, **report}, sort_keys=True)
    if report["problems"]:
        logger.warning(line)
    else:
        logger.info(line)
    return report["problems"]
