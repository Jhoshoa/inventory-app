"""Mover las fotos de una tienda entre Cloudinary y Cloudflare R2.

En producción, dentro del contenedor de la API:

    python -m scripts.move_store_photos --store <id-de-la-tienda> --to r2 --dry-run
    python -m scripts.move_store_photos --store <id-de-la-tienda> --to r2

- `--dry-run` solo cuenta: no descarga, no sube, no cambia nada.
- Sin `--dry-run`, primero fija la tienda en el destino (las fotos nuevas ya van ahí) y
  después mueve cada foto: descarga, sube, cambia la dirección y borra la vieja.
- Si se corta o algo falla, se puede volver a correr: retoma lo que faltó.
- `--concurrency` (por defecto 4, máximo 16): cuántas fotos a la vez. Corre en su propio
  proceso: la API sigue atendiendo normal.

Imprime un JSON (solo conteos e ids) y sale con código 1 si alguna foto falló.
"""

import argparse
import asyncio
import json
import sys
from uuid import UUID

from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from src.config.settings import settings
from src.infrastructure.services.cloudinary.photo_storage import CloudinaryPhotoStorage, close_cloudinary_client
from src.infrastructure.services.photo_migration import PhotoMoveError, move_store_photos
from src.infrastructure.services.photo_storages import PhotoStorages
from src.infrastructure.services.r2.photo_storage import close_r2_client
from src.presentation.dependencies import get_r2_storage


def _args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Mover las fotos de una tienda entre Cloudinary y R2.")
    parser.add_argument("--store", required=True, type=UUID, help="id de la tienda")
    parser.add_argument("--to", required=True, choices=["cloudinary", "r2"], dest="target")
    parser.add_argument("--dry-run", action="store_true", help="solo contar")
    parser.add_argument("--concurrency", type=int, default=4)
    return parser.parse_args(argv)


async def _run(args: argparse.Namespace) -> dict:
    engine = create_async_engine(settings.DATABASE_URL)
    storages = PhotoStorages(CloudinaryPhotoStorage(), get_r2_storage())
    try:
        async with async_sessionmaker(engine, expire_on_commit=False)() as session:
            report = await move_store_photos(
                session, storages, args.store, args.target, dry_run=args.dry_run, concurrency=args.concurrency
            )
        return report.as_dict()
    finally:
        await close_cloudinary_client()
        await close_r2_client()
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    args = _args(argv)
    try:
        report = asyncio.run(_run(args))
    except PhotoMoveError as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        return 2
    print(json.dumps(report, ensure_ascii=False, indent=1, sort_keys=True))
    return 1 if report["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
