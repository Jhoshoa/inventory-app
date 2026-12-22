"""Bloqueos de Postgres para que un trabajo corra una sola vez a la vez.

Con varios workers de gunicorn (WORKERS=2 en produccion) cada proceso arranca su
propio scheduler y los trabajos diarios se disparaban una vez por worker. El
primero que toma el bloqueo hace el trabajo; los demas lo saltan.

`pg_try_advisory_xact_lock` se suelta solo al terminar la transaccion (commit o
rollback): no hay que acordarse de liberarlo, ni queda tomado si el proceso muere.
"""

import zlib

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


def lock_key(name: str) -> int:
    """Numero estable (entre procesos y despliegues) para el nombre del trabajo."""
    return zlib.crc32(name.encode("utf-8"))


async def try_transaction_lock(session: AsyncSession, name: str) -> bool:
    """True si esta transaccion tomo el bloqueo `name` (o si la base no es Postgres)."""
    connection = await session.connection()
    if connection.dialect.name != "postgresql":
        # SQLite (tests y desarrollo) corre un solo proceso.
        return True
    result = await session.execute(
        text("SELECT pg_try_advisory_xact_lock(:key)"),
        {"key": lock_key(name)},
    )
    return bool(result.scalar())
