"""Quién puede anular qué venta.

- Con `sales.void` (el Dueño): cualquier venta completada, como siempre.
- Con `sales.void_own` (el Cajero, si el dueño se lo dio en Configuración → Personas):
  solo **sus propias** ventas y solo **mientras el día de caja en que se hicieron sigue
  abierto**. Después del cierre, el cuadre entregado no cambia; eso queda para el dueño.
- Sin ninguno: no anula (403, como siempre).

El mismo objeto decide el botón (`can_void` de cada venta) y la anulación (la API se
niega aunque alguien llame directo), así nunca se contradicen.
"""

from dataclasses import dataclass
from uuid import UUID

from src.application.exceptions import ForbiddenError
from src.domain.entities.sale import Sale

NOT_OWN_SALE = "Solo puedes anular tus propias ventas. Pídele al dueño que la anule."
DAY_NOT_OPEN = "Solo puedes anular ventas del día de caja abierto. Pídele al dueño que la anule."


@dataclass(frozen=True)
class VoidRights:
    user_id: UUID
    any_sale: bool = False
    own_open_day: bool = False
    open_business_day_id: UUID | None = None

    @property
    def allowed(self) -> bool:
        return self.any_sale or self.own_open_day

    def refusal(self, sale: Sale) -> str | None:
        """Por qué esta persona no puede anular esta venta (None = sí puede).
        No mira el estado de la venta: eso lo dice el caso de uso con su propio error."""
        if self.any_sale:
            return None
        if not self.own_open_day:
            return "Permiso requerido: owner"
        if sale.created_by_user_id != self.user_id:
            return NOT_OWN_SALE
        if self.open_business_day_id is None or sale.business_day_id != self.open_business_day_id:
            return DAY_NOT_OPEN
        return None

    def can_void(self, sale: Sale) -> bool:
        return sale.status == "completed" and self.refusal(sale) is None

    def check(self, sale: Sale) -> None:
        reason = self.refusal(sale)
        if reason is not None:
            raise ForbiddenError(reason)
