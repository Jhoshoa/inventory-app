"""Personas para las pruebas (Fase 6c: `users.store_id`/`role` ya no existen).

`person(...)` devuelve las filas de una persona como las deja la app: la cuenta (`users`),
su membresía en el negocio y, si no es dueña, la Principal en `membership_branches`. Se
usa con `session.add_all(person(...))` o `[*person(...), ...]`.

La sucursal la completa un `before_flush` **solo para las filas que arma este helper**
(marcadas): así ninguna prueba de la app queda tapada si el código se olvidara de asignar
la Principal (eso lo hace `ensure_primary_branch` y tiene sus pruebas).
"""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import event, select
from sqlalchemy.orm import Session

from src.infrastructure.database.branch_defaults import _PENDING_ATTR
from src.infrastructure.database.models import BranchModel, MembershipBranchModel, MembershipModel, StoreModel, UserModel

_MARK = "_test_person_primary"


def person(
    *,
    store_id: UUID | None = None,
    role: str = "cashier",
    is_active: bool = True,
    membership_created_at: datetime | None = None,
    **account: Any,
) -> list[Any]:
    account.setdefault("id", uuid4())
    user = UserModel(is_active=is_active, **account)
    if store_id is None:
        return [user]
    now = datetime.now(UTC)
    membership = MembershipModel(
        id=uuid4(),
        user_id=user.id,
        store_id=store_id,
        role=role if role in ("owner", "manager", "cashier") else "cashier",
        is_active=is_active,
        created_at=membership_created_at or account.get("created_at") or now,
        updated_at=now,
    )
    rows: list[Any] = [user, membership]
    if membership.role != "owner":
        link = MembershipBranchModel(membership_id=membership.id, store_id=store_id)
        setattr(link, _MARK, True)
        rows.append(link)
    return rows


@event.listens_for(Session, "before_flush")
def _primary_for_test_people(session: Session, flush_context: Any, instances: Any) -> None:
    links = [o for o in session.new if isinstance(o, MembershipBranchModel) and getattr(o, _MARK, False)]
    if not links:
        return
    # Negocios nuevos de este flush: su Principal ya tiene id (branch_defaults.assign_branches).
    pending = {
        o.id: o.__dict__.get(_PENDING_ATTR) for o in session.new if isinstance(o, StoreModel)
    }
    pending.update(
        {o.store_id: o.id for o in session.new if isinstance(o, BranchModel) and o.is_primary}
    )
    for link in links:
        if link.branch_id is not None:
            continue
        branch_id = pending.get(link.store_id)
        if branch_id is None:
            with session.no_autoflush:
                branch_id = session.execute(
                    select(BranchModel.id).where(BranchModel.store_id == link.store_id, BranchModel.is_primary.is_(True))
                ).scalar_one()
        link.branch_id = branch_id


async def set_role(session, user_id: UUID, role: str, store_id: UUID | None = None) -> None:
    """Cambia el rol de la persona en el negocio (por defecto el de desarrollo), como lo hace
    la app (`UserRepository.update_role`: la membresía y, si no es dueña, la Principal)."""
    from src.infrastructure.database.repositories.user_repository import UserRepository
    from src.presentation import dependencies

    changed = await UserRepository(session).update_role(store_id or dependencies.DEV_STORE_ID, user_id, role)
    assert changed is not None, "la persona no tiene membresía en ese negocio"
    await session.commit()


async def move_to_store(session, user_id: UUID, from_store: UUID, to_store: UUID, role: str = "owner") -> None:
    """Lo que antes era cambiar `users.store_id`: deja la membresía anterior inactiva y crea
    la del negocio nuevo."""
    from sqlalchemy import update

    await session.execute(
        update(MembershipModel)
        .where(MembershipModel.user_id == user_id, MembershipModel.store_id == from_store)
        .values(is_active=False)
    )
    now = datetime.now(UTC)
    membership = MembershipModel(
        id=uuid4(), user_id=user_id, store_id=to_store, role=role, is_active=True, created_at=now, updated_at=now
    )
    session.add(membership)
    if role != "owner":
        link = MembershipBranchModel(membership_id=membership.id, store_id=to_store)
        setattr(link, _MARK, True)
        session.add(link)
    await session.commit()


async def primary_stock(session, product_id) -> tuple[int, int] | None:
    """(stock, mínimo) del producto en la Principal (`product_stock`, Fase 6c: la única
    fuente). None si no tiene fila."""
    from src.infrastructure.database.models.product_stock_model import ProductStockModel

    session.expire_all()
    row = (
        await session.execute(
            select(ProductStockModel.quantity, ProductStockModel.min_stock)
            .join(BranchModel, BranchModel.id == ProductStockModel.branch_id)
            .where(ProductStockModel.product_id == UUID(str(product_id)), BranchModel.is_primary.is_(True))
        )
    ).first()
    return (int(row[0]), int(row[1])) if row else None


async def set_active(session, user_id: UUID, is_active: bool, store_id: UUID | None = None) -> None:
    """Dar de baja o de alta en el negocio (por defecto el de desarrollo), como la app."""
    from src.infrastructure.database.repositories.user_repository import UserRepository
    from src.presentation import dependencies

    changed = await UserRepository(session).update_status(store_id or dependencies.DEV_STORE_ID, user_id, is_active)
    assert changed is not None, "la persona no tiene membresía en ese negocio"
    await session.commit()
