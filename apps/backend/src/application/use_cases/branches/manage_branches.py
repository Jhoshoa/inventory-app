"""Configuración → Sucursales (plan de sucursales §6.4, mockup M3).

- Ver: el dueño ve todas (también las desactivadas); los demás, las suyas activas.
- Crear y volver a activar piden la función Multi-sucursal y respetan su límite
  (`limit_value`, None = sin tope) **bloqueando la fila del negocio**: dos altas a la vez
  no pasan el límite.
- Editar (nombre, dirección, teléfono) no pide la función: también se puede nombrar la
  Principal.
- Desactivar: nunca la Principal; sin stock, sin caja abierta y sin personas que solo
  trabajen ahí. Nunca se borra (las ventas viejas la siguen nombrando).
"""

from dataclasses import dataclass
from uuid import UUID

from src.application.exceptions import ApplicationError, ConflictError, ForbiddenError, NotFoundError
from src.domain.entities.branch import ADDRESS_MAX, NAME_MAX, PHONE_MAX, Branch
from src.domain.entities.features import FeatureState
from src.domain.repositories.branch_repository import IBranchRepository

FEATURE_OFF = "Tu plan no incluye Multi-sucursal. Escríbenos para activarlo."
PRIMARY_LOCKED = "La sucursal Principal no se puede desactivar."


def limit_message(limit: int) -> str:
    return f"Tu plan permite hasta {limit} sucursales activas. Desactiva una o escríbenos para ampliarlo."


def _clean(value: str | None, max_len: int, field: str) -> str | None:
    text = (value or "").strip()
    if len(text) > max_len:
        raise ApplicationError(f"Máximo {max_len} caracteres", {"field": field})
    return text or None


def _name(value: str | None) -> str:
    name = _clean(value, NAME_MAX, "name")
    if not name:
        raise ApplicationError("Escribe el nombre de la sucursal", {"field": "name"})
    return name


@dataclass
class BranchInput:
    name: str | None = None
    address: str | None = None
    phone: str | None = None


class ManageBranchesUseCase:
    def __init__(self, repo: IBranchRepository):
        self._repo = repo

    async def _ensure_room(self, store_id: UUID, feature: FeatureState) -> None:
        if not feature.active:
            raise ForbiddenError(FEATURE_OFF)
        await self._repo.lock_store(store_id)
        if feature.limit is not None and await self._repo.count_active(store_id) >= feature.limit:
            raise ConflictError(limit_message(feature.limit), {"code": "branch_limit", "limit": feature.limit})

    async def _ensure_name_free(self, store_id: UUID, name: str, exclude: UUID | None = None) -> None:
        if await self._repo.name_taken(store_id, name, exclude):
            raise ConflictError("Ya tienes una sucursal con ese nombre", {"field": "name"})

    async def _get(self, store_id: UUID, branch_id: UUID) -> Branch:
        branch = await self._repo.get(store_id, branch_id)
        if branch is None:
            raise NotFoundError("Sucursal no encontrada")
        return branch

    async def create(self, store_id: UUID, data: BranchInput, feature: FeatureState) -> Branch:
        name = _name(data.name)
        await self._ensure_room(store_id, feature)
        await self._ensure_name_free(store_id, name)
        return await self._repo.save(
            Branch(
                store_id=store_id,
                name=name,
                address=_clean(data.address, ADDRESS_MAX, "address"),
                phone=_clean(data.phone, PHONE_MAX, "phone"),
            )
        )

    async def update(self, store_id: UUID, branch_id: UUID, data: BranchInput) -> Branch:
        branch = await self._get(store_id, branch_id)
        if data.name is not None:
            branch.name = _name(data.name)
            await self._ensure_name_free(store_id, branch.name, branch.id)
        if data.address is not None:
            branch.address = _clean(data.address, ADDRESS_MAX, "address")
        if data.phone is not None:
            branch.phone = _clean(data.phone, PHONE_MAX, "phone")
        return await self._repo.save(branch)

    async def deactivate(self, store_id: UUID, branch_id: UUID) -> Branch:
        branch = await self._get(store_id, branch_id)
        if branch.is_primary:
            raise ConflictError(PRIMARY_LOCKED)
        if not branch.is_active:
            return branch
        units = await self._repo.stock_units(branch.id)
        if units > 0:
            raise ConflictError(
                f"Todavía hay {units} unidades en esta sucursal. Déjala en 0 antes de desactivarla.",
                {"code": "branch_has_stock", "units": units},
            )
        if await self._repo.has_open_day(branch.id):
            raise ConflictError("La caja de esta sucursal está abierta. Ciérrala antes de desactivarla.")
        transfers = await self._repo.open_transfers(store_id, branch.id)
        if transfers:
            raise ConflictError(
                "Esta sucursal tiene transferencias en camino o en borrador. Recíbelas o cancélalas antes de desactivarla.",
                {"code": "branch_has_transfers", "transfers": transfers},
            )
        people = await self._repo.people_only_here(store_id, branch.id)
        if people:
            raise ConflictError(
                "1 persona solo trabaja en esta sucursal. Asígnale otra primero."
                if people == 1
                else f"{people} personas solo trabajan en esta sucursal. Asígnales otra primero."
            )
        branch.is_active = False
        return await self._repo.save(branch)

    async def activate(self, store_id: UUID, branch_id: UUID, feature: FeatureState) -> Branch:
        branch = await self._get(store_id, branch_id)
        if branch.is_active:
            return branch
        await self._ensure_room(store_id, feature)
        branch.is_active = True
        return await self._repo.save(branch)
