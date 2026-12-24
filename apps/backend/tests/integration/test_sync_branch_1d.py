"""Fase 1d: sincronización por sucursal (plan de sucursales §7).

- El login y la renovación dicen con qué sucursal entra la persona (`user.branch_id`): la
  web nombra con ella su base sin conexión, también sin internet.
- La descarga trae el stock **de la sucursal** de la petición, con su versión, y un
  producto llega también si solo cambió su stock ahí. Ventas y movimientos, de esa sucursal.
- La próxima descarga empieza 2 minutos antes (no se pierde un cambio que terminó durante
  la descarga) y nunca antes de lo que pidió el equipo.
- El envío deja todo en la sucursal de la petición (aunque el negocio tenga varias). (En
  la 1d una venta de otra sucursal quedaba "por revisar"; desde la 3a descuenta el stock de
  esa sucursal: `test_branch_operations_3a.py`.)
- Ajustar el stock por la sincronización pide `stock.adjust` (antes cualquiera podía).
- Catálogo sin stock: `product.upsert` sin `stock` no lo toca (antes lo ponía en 0). Una app
  anterior que manda `stock`: se fija contra la Principal y queda un cambio registrado.
- Clientes viejos (sin cabecera de sucursal ni campos nuevos) siguen igual.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, update

from src.config.settings import settings
from src.infrastructure.database.models import BranchModel, MembershipBranchModel, MembershipModel
from src.infrastructure.database.models.product_model import ProductModel
from src.infrastructure.database.models.product_stock_model import ProductStockModel
from src.infrastructure.database.models.sale_model import SaleModel
from src.infrastructure.database.models.stock_movement_model import StockMovementModel
from tests.integration.test_auth_supabase_flows import LOGIN, supabase  # noqa: F401 - fixture
from tests.integration.test_memberships import OWNER_ID, STORE_ID, _act_as, _other_branch, _primary, _user

API = "/api/v1"


@pytest.fixture(params=["legacy", "branch"])
def stock_source(request, monkeypatch):
    monkeypatch.setattr(settings, "STOCK_READ_SOURCE", request.param)
    return request.param


async def _product(client, stock: int = 10, name: str | None = None) -> str:
    response = await client.post(
        f"{API}/products", json={"name": name or f"Arroz {uuid4().hex[:5]}", "price": "3.00", "stock": stock}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def _open_day(client) -> None:
    if (await client.get(f"{API}/store-day/current")).json()["status"] != "open":
        assert (await client.post(f"{API}/store-day/open")).status_code == 201


def _change(entity: str, operation: str, entity_id: str, payload: dict) -> dict:
    return {
        "client_change_id": f"{entity}-{uuid4()}",
        "entity": entity,
        "operation": operation,
        "entity_id": entity_id,
        "client_created_at": datetime.now(UTC).isoformat(),
        "payload": payload,
    }


async def _push(client, change: dict, branch: UUID | None = None) -> dict:
    headers = {"X-Branch-Id": str(branch)} if branch else {}
    response = await client.post(
        f"{API}/sync/push", json={"device_id": "device-1d", "changes": [change]}, headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()["results"][0]


async def _pull(client, since: str = "1970-01-01T00:00:00Z", branch: UUID | None = None) -> dict:
    headers = {"X-Branch-Id": str(branch)} if branch else {}
    response = await client.post(f"{API}/sync/pull", json={"device_id": "device-1d", "since": since}, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _pulled_product(body: dict, product_id: str) -> dict | None:
    return next(
        (c["payload"] for c in body["changes"] if c["entity"] == "product" and c["entity_id"] == product_id), None
    )


def _sale(product_id: str, **extra) -> dict:
    return _change(
        "sale", "create", str(uuid4()),
        {"payment_method": "efectivo", "items": [{"product_id": product_id, "quantity": 1}], **extra},
    )


async def _stock(session, product_id: str) -> int:
    session.expire_all()
    return (await session.get(ProductModel, UUID(product_id))).stock


# --- La sucursal con la que se entra ----------------------------------------------------------


async def test_login_and_refresh_say_the_branch_the_person_enters_with(client, supabase, db_session):  # noqa: F811
    login = await client.post(f"{API}/auth/login", json=LOGIN)
    assert login.status_code == 200, login.text
    user = login.json()["user"]
    assert user["branch_id"] == str(await _primary(db_session, UUID(user["store_id"])))

    supabase.refresh_result = supabase.sign_in_result
    refreshed = await client.post(f"{API}/auth/refresh", json={"refresh_token": "refresh-nuevo"})
    assert refreshed.status_code == 200, refreshed.text
    assert refreshed.json()["user"]["branch_id"] == user["branch_id"]


async def test_the_default_branch_follows_the_membership(db_session):
    from src.application.use_cases.auth.default_branch import default_branch_id
    from src.infrastructure.database.repositories.membership_repository import MembershipRepository

    repo = MembershipRepository(db_session)
    primary = await _primary(db_session)
    other = await _other_branch(db_session)
    assert await default_branch_id(repo, OWNER_ID, STORE_ID, "owner") == primary

    # Un cajero que solo trabaja en otra sucursal entra con ella.
    cashier = await _user(db_session)
    membership_id = (
        await db_session.execute(select(MembershipModel.id).where(MembershipModel.user_id == cashier))
    ).scalar_one()
    await db_session.execute(
        update(MembershipBranchModel).where(MembershipBranchModel.membership_id == membership_id).values(branch_id=other)
    )
    await db_session.commit()
    assert await default_branch_id(repo, cashier, STORE_ID, "cashier") == other

    # Sin sucursal asignada: no se sabe (entra igual; la web usa la base por negocio).
    await db_session.execute(
        MembershipBranchModel.__table__.delete().where(MembershipBranchModel.membership_id == membership_id)
    )
    await db_session.commit()
    assert await default_branch_id(repo, cashier, STORE_ID, "cashier") is None


# --- Descarga ---------------------------------------------------------------------------------


async def test_pull_brings_the_branch_stock_with_its_version(client, db_session, stock_source):
    product_id = await _product(client, stock=10)
    primary = await _primary(db_session)

    payload = _pulled_product(await _pull(client), product_id)
    assert payload["stock"] == 10
    assert payload["branch_id"] == str(primary)
    version = payload["stock_version"]
    assert version >= 1

    adjust = await client.patch(f"{API}/products/{product_id}/stock", json={"quantity": -3})
    assert adjust.status_code == 200, adjust.text
    payload = _pulled_product(await _pull(client), product_id)
    assert (payload["stock"], payload["stock_version"]) == (7, version + 1)


async def test_pull_with_another_branch_reads_that_branch_stock(client, db_session, monkeypatch):
    monkeypatch.setattr(settings, "STOCK_READ_SOURCE", "branch")
    product_id = await _product(client, stock=10)
    other = await _other_branch(db_session)
    db_session.add(ProductStockModel(product_id=UUID(product_id), branch_id=other, store_id=STORE_ID, quantity=4, min_stock=2))
    await db_session.commit()

    payload = _pulled_product(await _pull(client, branch=other), product_id)
    assert (payload["stock"], payload["min_stock"], payload["branch_id"]) == (4, 2, str(other))
    # Sin fila en esa sucursal: 0 (como en el resto de la app).
    second = await _product(client, stock=5)
    assert _pulled_product(await _pull(client, branch=other), second)["stock"] == 0


async def test_a_product_whose_stock_alone_changed_comes_down(client, db_session):
    product_id = await _product(client, stock=10)
    old = datetime.now(UTC) - timedelta(hours=2)
    await db_session.execute(update(ProductModel).where(ProductModel.id == UUID(product_id)).values(updated_at=old))
    await db_session.execute(update(ProductStockModel).where(ProductStockModel.product_id == UUID(product_id)).values(updated_at=old))
    await db_session.commit()
    since = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    assert _pulled_product(await _pull(client, since=since), product_id) is None

    # Solo cambió el stock de la sucursal (como hará una transferencia en la Fase 4).
    await db_session.execute(
        update(ProductStockModel)
        .where(ProductStockModel.product_id == UUID(product_id))
        .values(quantity=8, updated_at=datetime.now(UTC))
    )
    await db_session.commit()
    assert _pulled_product(await _pull(client, since=since), product_id) is not None


async def test_the_next_pull_starts_a_little_earlier_but_never_before_the_request(client):
    before = datetime.now(UTC)
    body = await _pull(client)
    next_since = datetime.fromisoformat(body["server_time"].replace("Z", "+00:00"))
    assert before - timedelta(minutes=2, seconds=5) <= next_since <= before - timedelta(minutes=2) + timedelta(seconds=5)

    future = (datetime.now(UTC) + timedelta(minutes=1)).isoformat()
    body = await _pull(client, since=future)
    assert datetime.fromisoformat(body["server_time"].replace("Z", "+00:00")) == datetime.fromisoformat(future)


async def test_pull_brings_only_the_sales_and_movements_of_the_branch(client, db_session):
    product_id = await _product(client, stock=10)
    await _open_day(client)
    sale = await client.post(f"{API}/sales", json={"items": [{"product_id": product_id, "quantity": 1}], "payment_method": "efectivo"})
    assert sale.status_code == 201, sale.text
    other = await _other_branch(db_session)

    primary_body = await _pull(client)
    assert any(c["entity"] == "sale" and c["entity_id"] == sale.json()["id"] for c in primary_body["changes"])
    other_body = await _pull(client, branch=other)
    assert not [c for c in other_body["changes"] if c["entity"] in ("sale", "stock_movement")]


# --- Envío ------------------------------------------------------------------------------------


async def test_an_offline_sale_lands_in_the_branch_of_the_request_even_with_several(client, db_session):
    product_id = await _product(client, stock=10)
    await _open_day(client)
    primary = await _primary(db_session)
    await _other_branch(db_session)  # Antes, con 2 sucursales activas, no se sabía dónde guardarla.

    change = _sale(product_id)
    result = await _push(client, change, branch=primary)
    assert result["status"] == "accepted", result
    db_session.expire_all()
    sale = await db_session.get(SaleModel, UUID(change["entity_id"]))
    assert sale.branch_id == primary
    movements = (await db_session.execute(select(StockMovementModel).where(StockMovementModel.sale_id == sale.id))).scalars().all()
    assert movements and all(m.branch_id == primary for m in movements)
    assert await _stock(db_session, product_id) == 9


async def test_a_sale_of_another_branch_uses_that_branch_and_never_the_primary(client, db_session):
    # Fase 3a: ya no queda "por revisar" por ser de otra sucursal. Va a la sucursal de la
    # venta: sin su jornada abierta (ni su stock) no se aplica, y nunca toca la Principal.
    product_id = await _product(client, stock=10)
    await _open_day(client)
    other = await _other_branch(db_session)

    change = _sale(product_id)
    result = await _push(client, change, branch=other)
    assert result["status"] == "conflict"
    db_session.expire_all()
    assert await db_session.get(SaleModel, UUID(change["entity_id"])) is None
    assert await _stock(db_session, product_id) == 10

    # El mismo cambio, en la Principal, se acepta (no queda como "duplicado").
    assert (await _push(client, change))["status"] == "accepted"


async def test_a_branch_the_sender_does_not_work_in_is_refused_without_applying(client, db_session, monkeypatch):
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")
    product_id = await _product(client, stock=10)
    await _open_day(client)
    other = await _other_branch(db_session)
    cashier = await _user(db_session)
    _act_as(cashier)

    change = _sale(product_id)
    response = await client.post(
        f"{API}/sync/push", json={"device_id": "device-1d", "changes": [change]}, headers={"X-Branch-Id": str(other)}
    )
    assert response.status_code == 409
    assert response.json()["code"] == "branch_context_mismatch"
    db_session.expire_all()
    assert await db_session.get(SaleModel, UUID(change["entity_id"])) is None


async def test_the_author_must_work_in_the_branch_of_the_sale(client, db_session):
    product_id = await _product(client, stock=10)
    await _open_day(client)
    primary = await _primary(db_session)
    other = await _other_branch(db_session)
    cashier = await _user(db_session)
    await db_session.execute(
        update(MembershipBranchModel)
        .where(MembershipBranchModel.membership_id == select(MembershipModel.id).where(MembershipModel.user_id == cashier).scalar_subquery())
        .values(branch_id=other)
    )
    await db_session.commit()

    change = _sale(product_id, sold_by_user_id=str(cashier))
    assert (await _push(client, change, branch=primary))["status"] == "accepted"
    db_session.expire_all()
    sale = await db_session.get(SaleModel, UUID(change["entity_id"]))
    # Vendió en una sucursal donde no trabaja: queda a nombre de quien la envía (como hoy).
    assert (sale.created_by_user_id, sale.synced_by_user_id) == (OWNER_ID, None)


async def test_an_old_client_without_branch_header_or_new_fields_works_as_before(client, db_session):
    product_id = await _product(client, stock=10)
    await _open_day(client)
    change = _sale(product_id)
    assert (await _push(client, change))["status"] == "accepted"
    db_session.expire_all()
    assert (await db_session.get(SaleModel, UUID(change["entity_id"]))).branch_id == await _primary(db_session)


# --- Stock por la sincronización --------------------------------------------------------------


async def test_a_cashier_cannot_adjust_stock_through_sync(client, db_session):
    product_id = await _product(client, stock=10)
    _act_as(await _user(db_session))
    result = await _push(client, _change("stock_movement", "create", product_id, {"product_id": product_id, "quantity_delta": 50}))
    assert result["status"] == "rejected"
    assert result["error"]["code"] == "forbidden"
    assert await _stock(db_session, product_id) == 10


async def test_a_stock_change_returns_the_branch_stock_version(client, db_session):
    product_id = await _product(client, stock=10)
    primary = await _primary(db_session)
    before = _pulled_product(await _pull(client), product_id)["stock_version"]

    result = await _push(
        client,
        _change("stock_movement", "create", product_id, {"product_id": product_id, "quantity_delta": -2, "branch_id": str(primary)}),
        branch=primary,
    )
    assert result["status"] == "accepted", result
    assert result["server_version"] == before + 1
    assert await _stock(db_session, product_id) == 8

    wrong = await _push(
        client,
        _change("stock_movement", "create", product_id, {"product_id": product_id, "quantity_delta": -1, "branch_id": str(uuid4())}),
    )
    assert wrong["status"] == "conflict"
    assert await _stock(db_session, product_id) == 8


async def test_a_stock_change_of_another_branch_goes_to_that_branch(client, db_session):
    # Fase 3a: antes quedaba "por revisar"; ahora suma en esa sucursal y no en la Principal.
    product_id = await _product(client, stock=10)
    other = await _other_branch(db_session)
    result = await _push(client, _change("stock_movement", "create", product_id, {"product_id": product_id, "quantity_delta": 5}), branch=other)
    assert result["status"] == "accepted", result
    assert await _stock(db_session, product_id) == 10
    row = await db_session.get(ProductStockModel, (UUID(product_id), other))
    assert row.quantity == 5


# --- Catálogo sin stock y apps anteriores -----------------------------------------------------


def _upsert(product_id: str, **payload) -> dict:
    return _change("product", "upsert", product_id, {"name": f"Fideo {product_id[:5]}", "price": "4.50", **payload})


async def test_a_catalog_change_without_stock_leaves_the_stock_alone(client, db_session):
    product_id = await _product(client, stock=10)
    result = await _push(client, _upsert(product_id))
    assert result["status"] == "accepted", result
    db_session.expire_all()
    product = await db_session.get(ProductModel, UUID(product_id))
    assert (str(product.price), product.stock) == ("4.50", 10)

    new_id = str(uuid4())
    assert (await _push(client, _upsert(new_id)))["status"] == "accepted"
    assert await _stock(db_session, new_id) == 0


async def test_an_old_app_setting_stock_becomes_a_recorded_change(client, db_session):
    product_id = await _product(client, stock=10)
    result = await _push(client, _upsert(product_id, stock=6))
    assert result["status"] == "accepted", result
    assert await _stock(db_session, product_id) == 6

    movement = (
        await db_session.execute(
            select(StockMovementModel).where(
                StockMovementModel.product_id == UUID(product_id), StockMovementModel.movement_type == "sync_stock_set"
            )
        )
    ).scalar_one()
    assert (movement.quantity_delta, movement.stock_after, movement.branch_id) == (-4, 6, await _primary(db_session))
    # Las dos tablas siguen iguales (trigger de la 057).
    row = (
        await db_session.execute(
            select(ProductStockModel.quantity).where(
                ProductStockModel.product_id == UUID(product_id), ProductStockModel.branch_id == await _primary(db_session)
            )
        )
    ).scalar_one()
    assert row == 6

    # El mismo número no deja ningún cambio.
    assert (await _push(client, _upsert(product_id, stock=6)))["status"] == "accepted"
    count = (
        await db_session.execute(select(StockMovementModel.id).where(StockMovementModel.movement_type == "sync_stock_set"))
    ).all()
    assert len(count) == 1


async def test_the_branch_of_a_held_sale_is_kept(client, db_session):
    # Las ventas en espera (tienda en consulta) guardan la sucursal del envío y se aplican ahí.
    from src.infrastructure.database.models.held_sync_change_model import HeldSyncChangeModel
    from src.infrastructure.database.repositories.sync_repository import SyncRepository

    product_id = await _product(client, stock=10)
    await _open_day(client)
    primary = await _primary(db_session)
    await _other_branch(db_session)
    sale_id = uuid4()
    db_session.add(
        HeldSyncChangeModel(
            store_id=STORE_ID, branch_id=primary, device_id="device-1d", client_change_id=f"held-{sale_id}",
            entity="sale", operation="create", entity_id=sale_id,
            payload={"payment_method": "efectivo", "items": [{"product_id": product_id, "quantity": 1}]},
            client_created_at=datetime.now(UTC), user_id=OWNER_ID, user_role="owner", status="held",
        )
    )
    await db_session.commit()

    assert await SyncRepository(db_session).apply_held_changes(STORE_ID) == 1
    await db_session.commit()
    sale = await db_session.get(SaleModel, sale_id)
    assert sale is not None and sale.branch_id == primary


async def test_branch_rows_exist_for_every_branch(db_session):
    # Sanidad: el negocio de los tests tiene su Principal activa.
    rows = (await db_session.execute(select(BranchModel).where(BranchModel.store_id == STORE_ID))).scalars().all()
    assert any(row.is_primary and row.is_active for row in rows)
