"""Cargar por CSV una sola vez (migración 062): la clave de la revisión hace que un
reintento no sume dos veces, y el mismo contenido en la misma sucursal hace poco pide
confirmar antes de sumar otra vez. En los dos modos de lectura del stock."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from src.config.settings import settings
from src.infrastructure.database.models import StockLoadModel, StockMovementModel
from tests.integration.test_branch_operations_3a import _at, _product, _seen_stock
from tests.integration.test_memberships import _other_branch
from tests.integration.test_stock_transfers_4a import _grant, released  # noqa: F401

API = "/api/v1"


@pytest.fixture(params=["legacy", "branch"], autouse=True)
def stock_source(request, monkeypatch):
    monkeypatch.setattr(settings, "STOCK_READ_SOURCE", request.param)
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")
    return request.param


async def _load(client, rows, *, branch=None, apply=False, key=None, confirm=False):
    body = {
        "rows": [{"line": i + 2, "code": code, "quantity": qty} for i, (code, qty) in enumerate(rows)],
        "apply": apply,
        "load_key": key,
        "confirm_repeat": confirm,
    }
    response = await client.post(f"{API}/stock-loads", json=body, headers=_at(branch))
    assert response.status_code == 200, response.text
    return response.json()


async def _movements(session, product_id: str) -> int:
    return await session.scalar(
        select(func.count()).select_from(StockMovementModel).where(
            StockMovementModel.product_id == UUID(product_id), StockMovementModel.movement_type == "stock_load"
        )
    )


@pytest.fixture
async def centro(db_session, released):  # noqa: F811
    await _grant(db_session)
    return await _other_branch(db_session)


async def test_retrying_with_the_same_key_adds_only_once(client, db_session, centro):
    rice = await _product(client, stock=0, sku="ARR-1")
    preview = await _load(client, [("ARR-1", 10)], branch=centro)
    key = preview["load_key"]
    assert key and preview["repeat"] is None

    first = await _load(client, [("ARR-1", 10)], branch=centro, apply=True, key=key)
    retry = await _load(client, [("ARR-1", 10)], branch=centro, apply=True, key=key)

    assert (first["applied"], first["already_applied"]) == (True, False)
    assert (retry["applied"], retry["already_applied"], retry["units"]) == (False, True, 10)
    assert await _seen_stock(client, rice["id"], centro) == 10
    assert await _movements(db_session, rice["id"]) == 1
    assert await db_session.scalar(select(func.count()).select_from(StockLoadModel)) == 1


async def test_the_same_file_again_asks_before_adding(client, db_session, centro):
    rice = await _product(client, stock=0, sku="ARR-1", qr_code="7771")
    milk = await _product(client, stock=0, sku="LEC-1")
    key = (await _load(client, [("ARR-1", 10), ("LEC-1", 4)], branch=centro))["load_key"]
    await _load(client, [("ARR-1", 10), ("LEC-1", 4)], branch=centro, apply=True, key=key)

    # El mismo contenido con otro orden y el código de barras en vez del SKU.
    preview = await _load(client, [("LEC-1", 4), ("7771", 10)], branch=centro)
    assert preview["repeat"]["units"] == 14
    assert preview["load_key"] != key
    held = await _load(client, [("LEC-1", 4), ("7771", 10)], branch=centro, apply=True, key=preview["load_key"])
    assert (held["applied"], held["repeat"]["units"]) == (False, 14)
    assert await _seen_stock(client, rice["id"], centro) == 10

    confirmed = await _load(
        client, [("LEC-1", 4), ("7771", 10)], branch=centro, apply=True, key=preview["load_key"], confirm=True
    )
    assert confirmed["applied"] is True
    assert await _seen_stock(client, rice["id"], centro) == 20
    assert await _seen_stock(client, milk["id"], centro) == 8

    # Otras cantidades no son el mismo archivo.
    assert (await _load(client, [("ARR-1", 11), ("LEC-1", 4)], branch=centro))["repeat"] is None


async def test_the_warning_is_per_branch_and_recent(client, db_session, centro):
    await _product(client, stock=0, sku="ARR-1")
    norte = await _other_branch(db_session)
    key = (await _load(client, [("ARR-1", 5)], branch=centro))["load_key"]
    await _load(client, [("ARR-1", 5)], branch=centro, apply=True, key=key)

    assert (await _load(client, [("ARR-1", 5)], branch=norte))["repeat"] is None

    load = await db_session.get(StockLoadModel, UUID(key))
    load.created_at = datetime.now(UTC) - timedelta(days=8)
    await db_session.commit()
    assert (await _load(client, [("ARR-1", 5)], branch=centro))["repeat"] is None


async def test_a_key_of_another_file_or_branch_is_refused(client, db_session, centro):
    await _product(client, stock=0, sku="ARR-1")
    norte = await _other_branch(db_session)
    key = (await _load(client, [("ARR-1", 5)], branch=centro))["load_key"]
    await _load(client, [("ARR-1", 5)], branch=centro, apply=True, key=key)

    for rows, branch in (([("ARR-1", 6)], centro), ([("ARR-1", 5)], norte)):
        response = await client.post(
            f"{API}/stock-loads",
            json={"rows": [{"line": 2, "code": c, "quantity": q} for c, q in rows], "apply": True, "load_key": key},
            headers=_at(branch),
        )
        assert response.status_code == 409, response.text
        assert "otro archivo" in response.json()["detail"]


async def test_an_unknown_key_loads_normally(client, db_session, centro):
    rice = await _product(client, stock=0, sku="ARR-1")
    done = await _load(client, [("ARR-1", 2)], branch=centro, apply=True, key=str(uuid4()))
    assert done["applied"] is True
    assert await _seen_stock(client, rice["id"], centro) == 2


async def test_rows_with_errors_give_no_key(client, db_session, centro):
    preview = await _load(client, [("NO-EXISTE", 2)], branch=centro)
    assert (preview["errors"], preview["load_key"]) == (1, None)


@pytest.mark.skipif(
    __import__("tests.conftest", fromlist=["IS_SQLITE"]).IS_SQLITE, reason="la espera por la clave es de Postgres"
)
async def test_two_loads_with_the_same_key_at_once_add_only_once(client, db_session, centro):
    """Dos toques a la par (o un reintento mientras la primera sigue): la segunda espera a
    que la primera termine y no suma."""
    import asyncio

    from sqlalchemy.ext.asyncio import async_sessionmaker

    from src.application.use_cases.stock_loads.load_branch_stock import LoadBranchStockUseCase, LoadRow
    from src.infrastructure.database.repositories.product_repository import ProductRepository
    from src.infrastructure.database.repositories.stock_load_repository import StockLoadRepository
    from tests.integration.test_memberships import STORE_ID

    rice = await _product(client, stock=0, sku="ARR-1")
    key = UUID((await _load(client, [("ARR-1", 7)], branch=centro))["load_key"])
    await db_session.commit()

    factory = async_sessionmaker(db_session.bind, expire_on_commit=False)
    first_inside = asyncio.Event()

    async def load(hold: bool):
        async with factory() as session:
            loads = StockLoadRepository(session)
            if hold:
                original = loads.claim

                async def claim_and_wait(*args, **kwargs):
                    claimed = await original(*args, **kwargs)
                    first_inside.set()
                    await asyncio.sleep(0.3)
                    return claimed

                loads.claim = claim_and_wait
            else:
                await asyncio.wait_for(first_inside.wait(), 10)
            result = await LoadBranchStockUseCase(ProductRepository(session), loads).execute(
                STORE_ID, centro, [LoadRow(line=2, code="ARR-1", quantity=7)], apply=True, load_key=key
            )
            await session.commit()
            return (result.applied, result.already_applied)

    assert await asyncio.gather(load(True), load(False)) == [(True, False), (False, True)]
    db_session.expire_all()
    assert await _seen_stock(client, rice["id"], centro) == 7
    assert await _movements(db_session, rice["id"]) == 1
