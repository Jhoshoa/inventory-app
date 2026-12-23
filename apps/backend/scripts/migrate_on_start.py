"""Migraciones al arrancar el contenedor (entrypoint.sh), tolerando volver atrás.

Si la base está en una versión que este código conoce, se migra hasta la última
(`alembic upgrade head`), como siempre.

Si la base está en una versión **más nueva** que este código (se volvió a una imagen
anterior después de una migración), `alembic upgrade head` falla con "Can't locate
revision" y el contenedor quedaba reiniciándose sin parar: la vuelta atrás tumbaba la API.
Las migraciones de este proyecto son aditivas mientras dura una transición (expandir →
contraer, plan de sucursales §8), así que el código anterior funciona con la base nueva:
no se migra, se avisa fuerte en el log y la API arranca.

Cualquier otro error (base caída, migración que falla) sigue cortando el arranque.
"""

import asyncio
import sys

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy.ext.asyncio import create_async_engine

from src.config.settings import settings

UPGRADE = "upgrade"
SKIP_NEWER_DATABASE = "skip_newer_database"


def decide(current_heads: tuple[str, ...], known_revisions: set[str]) -> str:
    """`upgrade`, salvo que la base esté en una versión que este código no conoce."""
    if any(head not in known_revisions for head in current_heads):
        return SKIP_NEWER_DATABASE
    return UPGRADE


async def _current_heads(url: str) -> tuple[str, ...]:
    engine = create_async_engine(url)
    try:
        async with engine.connect() as conn:
            return await conn.run_sync(lambda sync: tuple(MigrationContext.configure(sync).get_current_heads()))
    finally:
        await engine.dispose()


def main() -> int:
    config = Config("alembic.ini")
    script = ScriptDirectory.from_config(config)
    known = {revision.revision for revision in script.walk_revisions()}
    current = asyncio.run(_current_heads(settings.DATABASE_URL))

    if decide(current, known) == SKIP_NEWER_DATABASE:
        print(
            f"AVISO: la base está en la versión {', '.join(current)}, más nueva que este código "
            f"(conoce hasta {script.get_current_head()}). No se migra y la API arranca: es una "
            "vuelta atrás de código. Para bajar la base, usar la imagen nueva con "
            "`alembic downgrade`.",
            file=sys.stderr,
            flush=True,
        )
        return 0

    command.upgrade(config, "head")
    return 0


if __name__ == "__main__":
    sys.exit(main())
