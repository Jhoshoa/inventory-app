"""Configuración → Negocio → "País y moneda" (plan Internacional I1, D-I3 y D-I4).

- País, moneda y zona se validan juntos contra `domain/entities/countries.py`.
- **La moneda se bloquea al abrir la primera caja** (o si ya hay ventas): cambiarla haría
  leer el historial en otra moneda ("100 Bs" pasaría a "100 CLP"). Toda venta, también la
  sin conexión, necesita una caja abierta, así que basta con eso. La fila de la tienda se
  bloquea mientras se revisa: abrir la primera caja escribe esa misma fila, y los dos no se
  cruzan.
- **La zona horaria no se cambia con la caja abierta**: el día de esa caja se calculó con la
  zona anterior. Con la caja cerrada sí (solo mueve dónde cae cada día en los reportes).
- Se registra en el log (`store.locale_changed`) quién cambió qué.
"""

import logging
from dataclasses import dataclass
from uuid import UUID

from src.application.exceptions import ConflictError, NotFoundError
from src.domain.entities.countries import StoreLocale, resolve_store_locale
from src.domain.repositories.store_business_day_repository import IStoreBusinessDayRepository
from src.domain.repositories.store_repository import IStoreRepository

logger = logging.getLogger(__name__)

CURRENCY_LOCKED = (
    "La moneda no se puede cambiar después de abrir la primera caja: las ventas ya "
    "registradas se leerían en otra moneda."
)
TIMEZONE_WHILE_OPEN = "Cierra la caja antes de cambiar la zona horaria."


@dataclass
class UpdateStoreLocaleInput:
    store_id: UUID
    user_id: UUID
    country: str
    currency: str | None = None
    timezone: str | None = None


def currency_locked(first_business_date: object | None, has_sales: bool) -> bool:
    return first_business_date is not None or has_sales


class UpdateStoreLocaleUseCase:
    def __init__(self, store_repo: IStoreRepository, business_day_repo: IStoreBusinessDayRepository):
        self._stores = store_repo
        self._days = business_day_repo

    async def execute(self, data: UpdateStoreLocaleInput) -> StoreLocale:
        wanted = resolve_store_locale(data.country, data.currency, data.timezone)  # ValueError → 400
        locked = await self._stores.lock_for_locale_change(data.store_id)
        if locked is None:
            raise NotFoundError("Tienda no encontrada")
        store, has_sales = locked
        current = StoreLocale(store.country, store.currency, store.locale, store.timezone)
        if wanted == current:
            return current
        if wanted.currency != store.currency and currency_locked(store.first_business_date, has_sales):
            raise ConflictError(CURRENCY_LOCKED)
        if wanted.timezone != store.timezone and await self._days.get_open_by_store(store.id) is not None:
            raise ConflictError(TIMEZONE_WHILE_OPEN)
        await self._stores.set_locale(store.id, wanted.country, wanted.currency, wanted.locale, wanted.timezone)
        logger.info(
            "store.locale_changed",
            extra={
                "store_id": str(store.id),
                "user_id": str(data.user_id),
                "before": current.__dict__,
                "after": wanted.__dict__,
            },
        )
        return wanted
