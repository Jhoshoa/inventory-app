from dataclasses import dataclass
from uuid import UUID

from src.application.exceptions import ConflictError, NotFoundError
from src.application.use_cases.sales.void_rights import VoidRights
from src.domain.entities.sale import Sale
from src.domain.repositories.product_repository import IProductRepository
from src.domain.repositories.sale_repository import ISaleRepository


@dataclass
class VoidSaleInput:
    store_id: UUID
    sale_id: UUID
    reason: str
    user_id: UUID | None = None
    # Quién anula y con qué alcance (None = sin límites: código interno y tests viejos).
    rights: VoidRights | None = None


class VoidSaleUseCase:
    def __init__(self, sale_repo: ISaleRepository, product_repo: IProductRepository):
        self._sale_repo = sale_repo
        self._product_repo = product_repo

    async def execute(self, input: VoidSaleInput) -> Sale:
        sale = await self._sale_repo.get_by_id(input.store_id, input.sale_id)
        if not sale:
            raise NotFoundError("Venta no encontrada")
        if sale.status == "voided":
            raise ConflictError("La venta ya fue anulada")
        if sale.status != "completed":
            raise ConflictError("Solo se pueden anular ventas completadas")
        if input.rights is not None:
            input.rights.check(sale)

        await self._product_repo.batch_update_stock(
            input.store_id,
            [
                (item.product_id, item.quantity, "sale_void", input.reason, sale.id, sale.device_id)
                for item in sale.items
            ],
            # El stock vuelve a la sucursal de la venta, no a la de quien anula.
            branch_id=sale.branch_id,
        )

        voided = await self._sale_repo.mark_voided(input.store_id, input.sale_id, input.reason, input.user_id)
        if not voided:
            raise NotFoundError("Venta no encontrada")
        return voided
