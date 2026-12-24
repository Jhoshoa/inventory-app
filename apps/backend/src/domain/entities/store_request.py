"""Solicitudes de la cuenta (Fase 5c, plan de sucursales §14.12.6).

El dueño no puede crear otro negocio solo: lo pide y la plataforma lo crea. La misma
solicitud sirve para "Quiero más sucursales" y "Quiero esta función".
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

KIND_NEW_STORE = "new_store"
KIND_MORE_BRANCHES = "more_branches"
KIND_FEATURE = "feature"
REQUEST_KINDS = (KIND_NEW_STORE, KIND_MORE_BRANCHES, KIND_FEATURE)

STATUS_OPEN = "open"
STATUS_APPROVED = "approved"
STATUS_REJECTED = "rejected"

# Un dueño no llena la bandeja: hasta 2 solicitudes abiertas a la vez.
MAX_OPEN_PER_USER = 2
# Días de prueba que el admin puede dar a un negocio nuevo.
MAX_TRIAL_DAYS = 90
# Sin prueba: días para pagar el primer mes (por defecto, la gracia de siempre).
DEFAULT_PAY_DAYS = 7
MAX_PAY_DAYS = 30


@dataclass
class StoreRequest:
    id: UUID
    user_id: UUID
    user_email: str
    kind: str
    created_at: datetime
    store_id: UUID | None = None
    store_name: str | None = None
    business_type: str | None = None
    city: str | None = None
    feature_key: str | None = None
    branches_wanted: int | None = None
    note: str | None = None
    status: str = STATUS_OPEN
    decision_note: str | None = None
    decided_by_email: str | None = None
    decided_at: datetime | None = None
    created_store_id: UUID | None = None
    idempotency_key: str | None = None

    @property
    def is_open(self) -> bool:
        return self.status == STATUS_OPEN

    @staticmethod
    def create(*, user_id: UUID, user_email: str, kind: str, **fields) -> StoreRequest:
        return StoreRequest(id=uuid.uuid4(), user_id=user_id, user_email=user_email, kind=kind, created_at=datetime.now(UTC), **fields)
