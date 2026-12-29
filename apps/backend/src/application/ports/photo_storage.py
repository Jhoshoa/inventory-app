from abc import ABC, abstractmethod


class InvalidImageError(ValueError):
    """La imagen no se pudo leer (dañada, demasiado grande en píxeles o de un formato raro)."""


class IPhotoStorage(ABC):
    @abstractmethod
    async def upload(self, image_bytes: bytes, public_id: str) -> str: ...

    @abstractmethod
    async def delete(self, public_id: str) -> None: ...
