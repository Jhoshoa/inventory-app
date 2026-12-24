from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel


class SalesByPaymentMethodDTO(BaseModel):
    payment_method: str
    total: Decimal
    count: int


class TopProductDTO(BaseModel):
    product_id: UUID
    product_name: str
    quantity: int
    total: Decimal


class SalesByBranchDTO(BaseModel):
    branch_id: UUID
    name: str
    total_sales: Decimal
    sales_count: int


class SalesReportDTO(BaseModel):
    from_date: date | datetime
    to_date: date | datetime
    first_business_date: date | None = None
    total_sales: Decimal
    sales_count: int
    items_count: int
    by_payment_method: list[SalesByPaymentMethodDTO]
    top_products: list[TopProductDTO]
    # Solo en el consolidado (Fase 3d): ventas de cada sucursal, la Principal primero.
    by_branch: list[SalesByBranchDTO] | None = None
