"""Lo que el borrado de una cuenta necesita de afuera (fase B2)."""

from datetime import datetime
from typing import Protocol
from uuid import UUID


class IAccountPurger(Protocol):
    """Borra en la base, dentro de la transacción de la petición."""

    async def photo_urls(self, store_id: UUID) -> list[str]: ...

    async def purge_store(self, store_id: UUID, now: datetime) -> dict[str, int]: ...

    async def anonymize_user(self, user_id: UUID, email: str) -> dict[str, int]: ...


class IAuthAccountRemover(Protocol):
    """Borra el acceso (correo, clave y Google) en el proveedor de identidad."""

    async def delete_user(self, user_id: UUID) -> None: ...
