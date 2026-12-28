"""Borrar el acceso de una persona en Supabase Auth (fase B2).

Borra el usuario de `auth.users`: su correo, su clave y su cuenta de Google vinculada
(`auth.identities` se borra en cascada) y cierra sus sesiones. Si ya no existe, no es error.
"""

import logging
from uuid import UUID

from starlette.concurrency import run_in_threadpool

from src.infrastructure.auth.supabase_client import get_supabase_admin_client

logger = logging.getLogger(__name__)


class SupabaseAuthAccountRemover:
    async def delete_user(self, user_id: UUID) -> None:
        admin = get_supabase_admin_client()
        try:
            await run_in_threadpool(admin.auth.admin.delete_user, str(user_id))
        except Exception as exc:  # el SDK lanza AuthApiError; 404 = ya no está
            status = getattr(exc, "status", None)
            if status == 404 or "not found" in str(exc).lower():
                logger.info("account_deletion.auth_already_gone", extra={"user_id": str(user_id)})
                return
            raise
