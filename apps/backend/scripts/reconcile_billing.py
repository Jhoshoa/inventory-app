"""Revisión del cobro a mano (plan de sucursales §14.12.8, Fase 5f). Solo lee.

En producción, dentro del contenedor de la API:

    python -m scripts.reconcile_billing

Imprime un JSON con cada revisión (cuántas tiendas, cargos o pagos y unos pocos ids, sin
nombres ni correos) y sale con código 1 si algo no cuadra. Es lo mismo que corre el trabajo
diario a las 8:30.
"""

import asyncio
import json
import sys

from sqlalchemy.ext.asyncio import create_async_engine

from src.config.settings import settings
from src.infrastructure.database.billing_reconciliation import reconcile_billing


async def _run() -> dict:
    engine = create_async_engine(settings.DATABASE_URL)
    try:
        async with engine.connect() as conn:
            return await reconcile_billing(conn)
    finally:
        await engine.dispose()


def main() -> int:
    report = asyncio.run(_run())
    print(json.dumps(report, ensure_ascii=False, indent=1, sort_keys=True))
    return 1 if report["problems"] else 0


if __name__ == "__main__":
    sys.exit(main())
