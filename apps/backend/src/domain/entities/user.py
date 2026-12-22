from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass
class User:
    id: UUID
    email: str
    store_id: UUID | None = None
    full_name: str | None = None
    role: str = "cashier"
    is_active: bool = True
    # Rol del personal de la plataforma (admin | billing | support) o None.
    platform_role: str | None = None
    last_login_at: datetime | None = None
    updated_at: datetime | None = None

    @property
    def is_platform_admin(self) -> bool:
        return self.platform_role == "admin"
