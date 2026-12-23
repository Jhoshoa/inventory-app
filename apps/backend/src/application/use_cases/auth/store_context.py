"""Qué negocio pide cada petición y si la persona puede usarlo (plan de sucursales §3.6).

El navegador solo *propone* el negocio con la cabecera X-Store-Id; la API decide. En la
Fase 0 cada persona tiene un solo negocio (users.store_id): la cabecera es opcional y,
si viene, tiene que ser ese. En la Fase 1 se valida contra las membresías y se suma la
sucursal (X-Branch-Id).
"""

from uuid import UUID

from src.application.exceptions import StoreContextMismatchError

STORE_HEADER = "x-store-id"


def check_requested_store(requested: str | None, active_store_id: UUID) -> None:
    """Sin cabecera: el negocio de la persona (como siempre). Con cabecera: debe coincidir."""
    if requested is None or not requested.strip():
        return
    try:
        requested_id = UUID(requested.strip())
    except ValueError as exc:
        raise StoreContextMismatchError() from exc
    if requested_id != active_store_id:
        raise StoreContextMismatchError()
