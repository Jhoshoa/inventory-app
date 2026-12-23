from abc import ABC, abstractmethod

from src.domain.entities.plan import Plan


class IPlanRepository(ABC):
    @abstractmethod
    async def current(self) -> dict[str, Plan]:
        """Precio vigente de cada plan: la última fila de cada código ya en vigencia."""

    @abstractmethod
    async def codes(self) -> set[str]:
        """Todos los códigos usados alguna vez (también retirados): un código no se reusa."""

    @abstractmethod
    async def history(self, code: str, limit: int = 20) -> list[Plan]: ...

    @abstractmethod
    async def add(self, plan: Plan) -> Plan: ...
