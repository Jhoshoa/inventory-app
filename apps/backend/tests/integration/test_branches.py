"""Sucursal implícita (branch_defaults.py): todo negocio nace con su Principal y lo que
se guarda sin sucursal va a la única sucursal activa del negocio, nunca a una adivinada."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError

from src.domain.entities.store import Store
from src.infrastructure.database.branch_defaults import BranchRequiredError
from src.infrastructure.database.models import (
    BranchModel,
    SaleModel,
    StoreBusinessDayModel,
    StoreModel,
)
from src.infrastructure.database.models.branch_model import BRANCH_SCOPED_TABLES
from src.infrastructure.database.models.product_model import Base
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation import dependencies
from tests.conftest import IS_SQLITE


async def _branches(session, store_id):
    return (await session.execute(select(BranchModel).where(BranchModel.store_id == store_id))).scalars().all()


def _sale(store_id, **extra):
    return SaleModel(id=uuid.uuid4(), store_id=store_id, total=Decimal("10"), **extra)


async def test_every_store_is_born_with_its_primary_branch(db_session):
    # La tienda del fixture (creada como siempre, sin saber de sucursales).
    [dev] = await _branches(db_session, dependencies.DEV_STORE_ID)
    assert (dev.name, dev.is_primary, dev.is_active, dev.kind) == ("Principal", True, True, "store")
    assert (dev.address, dev.phone) == ("Av. Siempre Viva", "70000000")

    # Creada por el repositorio (registro de una dueña).
    store_id = uuid.uuid4()
    await StoreRepository(db_session).save(Store(id=store_id, name="Nueva", address="Calle 1", phone="71111111"))
    await db_session.commit()
    [branch] = await _branches(db_session, store_id)
    assert (branch.name, branch.is_primary, branch.address) == ("Principal", True, "Calle 1")


async def test_new_store_and_its_first_sale_in_the_same_transaction(db_session):
    # Misma transacción: el negocio (y con él su Principal) y después su primera venta.
    store = StoreModel(id=uuid.uuid4(), name="Todo junto", timezone="America/La_Paz")
    db_session.add(store)
    await db_session.flush()
    sale = _sale(store.id)
    db_session.add(sale)
    await db_session.commit()
    [branch] = await _branches(db_session, store.id)
    assert sale.branch_id == branch.id


async def test_rows_without_branch_go_to_the_single_active_branch(db_session):
    sale = _sale(dependencies.DEV_STORE_ID)
    db_session.add(sale)
    await db_session.commit()
    [primary] = await _branches(db_session, dependencies.DEV_STORE_ID)
    assert sale.branch_id == primary.id

    # Una sucursal desactivada no cuenta: sigue habiendo una sola activa.
    db_session.add(BranchModel(store_id=dependencies.DEV_STORE_ID, name="Cerrada", is_active=False))
    await db_session.commit()
    other = _sale(dependencies.DEV_STORE_ID)
    db_session.add(other)
    await db_session.commit()
    assert other.branch_id == primary.id


async def test_with_two_active_branches_the_branch_is_never_guessed(db_session):
    centro_id = uuid.uuid4()
    db_session.add(BranchModel(id=centro_id, store_id=dependencies.DEV_STORE_ID, name="Centro"))
    await db_session.commit()

    db_session.add(_sale(dependencies.DEV_STORE_ID))
    with pytest.raises(BranchRequiredError, match="2 sucursales activas"):
        await db_session.flush()
    await db_session.rollback()

    explicit = _sale(dependencies.DEV_STORE_ID, branch_id=centro_id)
    db_session.add(explicit)
    await db_session.commit()
    assert explicit.branch_id == centro_id


async def test_a_store_left_without_branches_gets_its_primary_when_it_first_needs_one(db_session):
    # Lo que pasaría con un negocio creado por el código anterior durante el despliegue.
    store_id = uuid.uuid4()
    db_session.add(StoreModel(id=store_id, name="Vieja", address="Calle 9", timezone="America/La_Paz"))
    await db_session.commit()
    await db_session.execute(delete(BranchModel).where(BranchModel.store_id == store_id))
    await db_session.commit()
    db_session.info.clear()

    sale = _sale(store_id)
    db_session.add(sale)
    await db_session.commit()
    [branch] = await _branches(db_session, store_id)
    assert (branch.is_primary, branch.address, sale.branch_id) == (True, "Calle 9", branch.id)


async def test_one_business_day_per_branch_and_date(db_session):
    centro = BranchModel(store_id=dependencies.DEV_STORE_ID, name="Centro")
    db_session.add(centro)
    await db_session.commit()
    [primary] = [b for b in await _branches(db_session, dependencies.DEV_STORE_ID) if b.is_primary]

    def day(branch_id):
        return StoreBusinessDayModel(
            store_id=dependencies.DEV_STORE_ID,
            branch_id=branch_id,
            business_date=date(2026, 12, 23),
            status="open",
            opened_at=datetime.now(UTC),
            opened_by_user_id=dependencies.DEV_USER_ID,
        )

    db_session.add_all([day(primary.id), day(centro.id)])
    await db_session.commit()
    db_session.add(day(primary.id))
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()
    count = await db_session.scalar(select(func.count()).select_from(StoreBusinessDayModel))
    assert count == 2


@pytest.mark.skipif(IS_SQLITE, reason="SQLite de los tests no revisa claves foráneas")
async def test_a_row_cannot_point_to_another_stores_branch(db_session):
    other_id = uuid.uuid4()
    db_session.add(StoreModel(id=other_id, name="Otra", timezone="America/La_Paz"))
    await db_session.commit()
    [other_branch] = await _branches(db_session, other_id)

    db_session.add(_sale(dependencies.DEV_STORE_ID, branch_id=other_branch.id))
    with pytest.raises(IntegrityError):
        await db_session.commit()


def test_every_branch_scoped_table_has_the_column_and_the_composite_key():
    for name in BRANCH_SCOPED_TABLES:
        table = Base.metadata.tables[name]
        assert table.c.branch_id.nullable is False, name
        fks = [fk for fk in table.foreign_key_constraints if fk.name == f"fk_{name}_branch"]
        assert len(fks) == 1, name
        assert [c.name for c in fks[0].columns] == ["store_id", "branch_id"], name
        assert [e.target_fullname for e in fks[0].elements] == ["branches.store_id", "branches.id"], name
