from abc import ABC, abstractmethod
from datetime import date, datetime
from typing import Any
from uuid import UUID

from src.domain.entities.sale import Sale


class ISaleRepository(ABC):
    @abstractmethod
    async def save(self, sale: Sale) -> Sale: ...

    @abstractmethod
    async def get_by_id(self, store_id: UUID, sale_id: UUID) -> Sale | None: ...

    @abstractmethod
    async def list_by_store(
        self,
        store_id: UUID,
        *,
        start_at: datetime | None = None,
        end_at: datetime | None = None,
        status: str = "all",
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[Sale], int]: ...

    @abstractmethod
    async def sales_summary_for_range(self, store_id: UUID, start: datetime, end: datetime) -> dict[str, Any]: ...

    @abstractmethod
    async def sales_summary_for_business_date_range(
        self,
        store_id: UUID,
        from_date: date,
        to_date: date,
    ) -> dict[str, Any]: ...

    @abstractmethod
    async def sales_summary_for_business_day(self, store_id: UUID, business_day_id: UUID) -> dict[str, Any]: ...

    @abstractmethod
    async def sales_closing_summary_for_business_day(self, store_id: UUID, business_day_id: UUID) -> dict[str, Any]: ...

    async def voids_by_person_for_business_days(
        self, store_id: UUID, business_day_ids: list[UUID]
    ) -> dict[UUID, list[dict[str, Any]]]:
        """Ventas anuladas de cada jornada agrupadas por quién las anuló:
        {jornada: [{user_id, name, count, total}]}, el que más anuló primero."""
        return {}

    @abstractmethod
    async def latest_sales(self, store_id: UUID, limit: int = 5) -> list[Sale]: ...

    @abstractmethod
    async def latest_sales_for_range(
        self,
        store_id: UUID,
        start: datetime,
        end: datetime,
        limit: int = 5,
    ) -> list[Sale]: ...

    @abstractmethod
    async def totals_by_payment_method(self, store_id: UUID, start: datetime, end: datetime) -> list[dict[str, Any]]: ...

    @abstractmethod
    async def totals_by_payment_method_for_business_date_range(
        self,
        store_id: UUID,
        from_date: date,
        to_date: date,
    ) -> list[dict[str, Any]]: ...

    @abstractmethod
    async def top_products(self, store_id: UUID, start: datetime, end: datetime, limit: int = 5) -> list[dict[str, Any]]: ...

    @abstractmethod
    async def top_products_for_business_date_range(
        self,
        store_id: UUID,
        from_date: date,
        to_date: date,
        limit: int = 5,
    ) -> list[dict[str, Any]]: ...

    @abstractmethod
    async def mark_voided(
        self, store_id: UUID, sale_id: UUID, reason: str, voided_by_user_id: UUID | None = None
    ) -> Sale | None: ...

    @abstractmethod
    async def list_for_export(self, store_id: UUID, start: datetime, end: datetime) -> list[dict[str, Any]]: ...

    @abstractmethod
    async def totals_by_branch(self, store_id: UUID, start: datetime, end: datetime) -> list[dict[str, Any]]: ...
