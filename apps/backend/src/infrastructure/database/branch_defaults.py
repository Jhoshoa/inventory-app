"""Sucursal implícita al guardar (plan de sucursales §9: "sucursal implícita").

Hasta la Fase 3 el código no elige sucursal: todo negocio tiene una sola, la Principal.
En vez de tocar cada caso de uso, esto se resuelve en un único lugar, antes de cada
`flush` de SQLAlchemy:

1. **Todo negocio nace con su Principal**: al guardar un `StoreModel` nuevo se crea su
   sucursal Principal en la misma transacción (copia dirección y teléfono).
2. **`branch_id` vacío = la única sucursal activa del negocio.** Si el negocio tiene
   varias sucursales activas **no se adivina**: se lanza `BranchRequiredError` (guardar
   una venta en otra sucursal es peor que no guardarla; la app sin conexión reintenta).
3. **Sucursal de la petición (Fase 3a):** cada petición con sesión registra su sucursal
   (`set_request_branch`, desde el contexto ya validado) y lo vacío de ese negocio va ahí.
   `use_branch(...)` la cambia mientras dura un bloque (cada grupo de la sincronización
   va a la sucursal de sus ventas). Las lecturas "del local" (stock, caja, ventas, lotes)
   filtran por la misma sucursal (`branch_filter`, `branch_stock.py`).
4. Un negocio sin ninguna sucursal (solo posible si lo creó código anterior a la
   migración 056 durante el despliegue) recibe su Principal en ese momento.

En Postgres la migración 056 instala un trigger con la misma regla, para lo que no pasa
por aquí (código viejo durante el despliegue, SQL a mano). Cuando la Fase 3 pase la
sucursal activa explícitamente, esto queda solo como red de seguridad.
"""

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import event, insert, select
from sqlalchemy.orm import Session

from src.infrastructure.database.models.branch_model import (
    BRANCH_SCOPED_TABLES,
    PRIMARY_BRANCH_NAME,
    BranchModel,
)
from src.infrastructure.database.models.store_model import StoreModel

# Por sesión (una petición): negocio → su única sucursal activa. Se vacía al deshacer.
_CACHE_KEY = "single_branch_by_store"
# Por sesión: negocio → sucursal de la petición (BranchScope).
_REQUEST_KEY = "request_branch_by_store"
# Id de la Principal que se insertará justo después de un negocio nuevo.
_PENDING_ATTR = "_primary_branch_id"


class BranchRequiredError(RuntimeError):
    """Se intentó guardar algo de una sucursal sin decir cuál, y el negocio tiene varias."""

    def __init__(self, store_id: Any, active_branches: int):
        super().__init__(
            f"Falta la sucursal: el negocio {store_id} tiene {active_branches} sucursales activas"
        )
        self.store_id = store_id
        self.active_branches = active_branches


def primary_branch_values(store_id: Any, address: Any, phone: Any, branch_id: Any | None = None) -> dict[str, Any]:
    now = datetime.now(UTC)
    return {
        "id": branch_id or uuid.uuid4(),
        "store_id": store_id,
        "name": PRIMARY_BRANCH_NAME,
        "kind": "store",
        "is_primary": True,
        "is_active": True,
        "address": address,
        "phone": phone,
        "created_at": now,
        "updated_at": now,
    }


def _single_active_branch(session: Session, store_id: Any, pending: dict[Any, Any]) -> Any | None:
    if store_id in pending:
        return pending[store_id]
    cache: dict[Any, Any] = session.info.setdefault(_CACHE_KEY, {})
    if store_id in cache:
        return cache[store_id]

    with session.no_autoflush:
        active = session.execute(
            select(BranchModel.id)
            .where(BranchModel.store_id == store_id, BranchModel.is_active.is_(True))
            .limit(2)
        ).scalars().all()
        if len(active) == 1:
            cache[store_id] = active[0]
            return active[0]
        if active:
            raise BranchRequiredError(store_id, len(active))
        has_any = session.execute(select(BranchModel.id).where(BranchModel.store_id == store_id).limit(1)).first()
        if has_any is not None:
            raise BranchRequiredError(store_id, 0)
        store = session.get(StoreModel, store_id)
        if store is None:
            # La clave foránea de la base rechazará la fila; no se inventa nada.
            return None
        # El negocio ya está en la base: su Principal se inserta ya, antes que las filas
        # de este flush que la van a nombrar.
        values = primary_branch_values(store.id, store.address, store.phone)
        session.execute(insert(BranchModel).values(**values))
    pending[store_id] = values["id"]
    return values["id"]


@dataclass(frozen=True)
class BranchScope:
    """La sucursal donde pasa lo que hace la petición. Desde la Fase 6a el stock de todas,
    también la Principal, se escribe en `product_stock` (`branch_stock.py`); `is_primary`
    queda para lo que es solo de la Principal (p. ej. la versión del producto)."""

    branch_id: Any
    is_primary: bool


def _registry(session: Any) -> dict[Any, BranchScope]:
    sync_session = getattr(session, "sync_session", session)
    return sync_session.info.setdefault(_REQUEST_KEY, {})


def set_request_branch(session: Any, store_id: Any, branch_id: Any | None, *, is_primary: bool) -> None:
    """Sucursal de toda la petición (la del contexto). `branch_id` None = sin sucursal: la
    regla de siempre (la única activa) y lecturas de todo el negocio."""
    if branch_id is None or store_id is None:
        return
    _registry(session)[store_id] = BranchScope(branch_id, is_primary)


def request_branch(session: Any, store_id: Any) -> BranchScope | None:
    """La sucursal de la petición para ese negocio, o None (sin contexto: catálogo público,
    tareas programadas, scripts)."""
    sync_session = getattr(session, "sync_session", session)
    return sync_session.info.get(_REQUEST_KEY, {}).get(store_id)


def branch_filter(session: Any, store_id: Any, column: Any) -> list[Any]:
    """Condición para leer solo lo de la sucursal de la petición; sin sucursal, nada (todo
    el negocio, como antes)."""
    scope = request_branch(session, store_id)
    return [column == scope.branch_id] if scope is not None else []


def clear_request_branch(session: Any, store_id: Any) -> None:
    """Lecturas de todo el negocio en esta petición (reportes consolidados, Fase 3d): solo
    rutas GET de reportes, que no escriben."""
    _registry(session).pop(store_id, None)


@contextmanager
def use_branch(session: Any, store_id: Any, branch_id: Any | None, *, is_primary: bool) -> Iterator[None]:
    """Lo de `store_id` va a `branch_id` mientras dure el bloque (y vuelve a la de antes).
    Acepta la sesión async o la de SQLAlchemy. `branch_id` None = no cambia nada."""
    chosen = _registry(session)
    previous = chosen.get(store_id)
    if branch_id is not None:
        chosen[store_id] = BranchScope(branch_id, is_primary)
    try:
        yield
    finally:
        if previous is None:
            chosen.pop(store_id, None)
        else:
            chosen[store_id] = previous


@event.listens_for(Session, "before_flush")
def assign_branches(session: Session, flush_context: Any, instances: Any) -> None:
    new_objects = list(session.new)
    if not new_objects:
        return

    # Principales que el código ya agregó en este flush.
    pending: dict[Any, Any] = {}
    for obj in new_objects:
        if isinstance(obj, BranchModel) and obj.is_primary and obj.store_id is not None:
            if obj.id is None:
                obj.id = uuid.uuid4()
            pending[obj.store_id] = obj.id

    # Negocios nuevos: su Principal se inserta justo después del negocio (after_insert),
    # así la fila del negocio ya existe y las filas de este flush la pueden nombrar.
    for obj in new_objects:
        if isinstance(obj, StoreModel):
            if obj.id is None:
                obj.id = uuid.uuid4()
            if obj.id not in pending:
                branch_id = uuid.uuid4()
                setattr(obj, _PENDING_ATTR, branch_id)
                pending[obj.id] = branch_id

    chosen: dict[Any, Any] = session.info.get(_REQUEST_KEY, {})
    for obj in new_objects:
        if getattr(obj, "__tablename__", None) not in BRANCH_SCOPED_TABLES:
            continue
        if obj.branch_id is not None or obj.store_id is None:
            continue
        if obj.store_id in chosen:
            obj.branch_id = chosen[obj.store_id].branch_id
            continue
        obj.branch_id = _single_active_branch(session, obj.store_id, pending)


@event.listens_for(StoreModel, "after_insert")
def insert_primary_branch(mapper: Any, connection: Any, store: StoreModel) -> None:
    branch_id = store.__dict__.pop(_PENDING_ATTR, None)
    if branch_id is None:
        return
    connection.execute(insert(BranchModel).values(**primary_branch_values(store.id, store.address, store.phone, branch_id)))


def forget_request_branches(session: Any) -> None:
    """Olvida la sucursal de la petición y lo recordado del negocio (para sesiones que
    sirven a varias peticiones: los tests)."""
    sync_session = getattr(session, "sync_session", session)
    sync_session.info.pop(_REQUEST_KEY, None)
    sync_session.info.pop(_CACHE_KEY, None)


@event.listens_for(Session, "after_rollback")
def forget_branches(session: Session) -> None:
    session.info.pop(_CACHE_KEY, None)
