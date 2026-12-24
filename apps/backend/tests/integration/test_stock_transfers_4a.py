"""Fase 4a: transferencias de stock entre sucursales (plan de sucursales §6.6 y §14.11).

- Borrador → enviar (sale del origen, lotes por FEFO) → recibir (entra al destino con las
  mismas fechas; lo que falta sale de "sin lote" y después del lote que vence más tarde)
  o cancelar (vuelve al origen, a los mismos lotes).
- Nada se descuenta dos veces: repetir un paso devuelve la transferencia tal cual.
- Si algo no alcanza al enviar, no sale nada.
- Permisos por sucursal; la función se pide para crear y enviar, no para recibir o cancelar.
- En los dos modos de lectura del stock (`legacy` y `branch`).
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from src.config.settings import settings
from src.infrastructure.database.models import StoreFeatureModel, StoreModel
from src.infrastructure.database.models.product_batch_model import ProductBatchModel
from src.infrastructure.database.models.stock_movement_model import StockMovementModel
from src.infrastructure.database.models.stock_transfer_model import StockTransferModel
from tests.integration.test_branch_operations_3a import _at, _open_day, _product, _seen_stock, _sell
from tests.integration.test_memberships import STORE_ID, _act_as, _other_branch, _primary, _user
from tests.integration.test_people_branches_3c import _manager_in

API = "/api/v1"
SOON = date.today() + timedelta(days=10)
LATER = date.today() + timedelta(days=40)


@pytest.fixture(params=["legacy", "branch"], autouse=True)
def stock_source(request, monkeypatch):
    monkeypatch.setattr(settings, "STOCK_READ_SOURCE", request.param)
    monkeypatch.setattr(settings, "MEMBERSHIP_READ_SOURCE", "membership")
    return request.param


@pytest.fixture
def released(monkeypatch):
    monkeypatch.setattr(settings, "MULTI_BRANCH_RELEASED", True)


async def _grant(session, *, expires_at=None) -> None:
    session.add(
        StoreFeatureModel(store_id=STORE_ID, feature="multi_branch", enabled=True, limit_value=3, expires_at=expires_at)
    )
    await session.commit()


async def _add(client, product_id: str, quantity: int, *, branch=None, expires_on: date | None = None) -> None:
    body = {"quantity": quantity}
    if expires_on:
        body["expires_on"] = expires_on.isoformat()
    response = await client.patch(f"{API}/products/{product_id}/stock", json=body, headers=_at(branch))
    assert response.status_code == 200, response.text


async def _lots(client, product_id: str, branch=None) -> dict[str, int]:
    response = await client.get(f"{API}/products/{product_id}/batches", headers=_at(branch))
    assert response.status_code == 200, response.text
    return {item["expires_on"]: item["quantity_remaining"] for item in response.json()["items"] if item["quantity_remaining"]}


async def _create(client, to_branch, items, *, branch=None, **extra):
    return await client.post(
        f"{API}/stock-transfers",
        json={"to_branch_id": str(to_branch), "items": items, **extra},
        headers=_at(branch),
    )


async def _draft(client, to_branch, items, *, branch=None) -> dict:
    response = await _create(client, to_branch, items, branch=branch)
    assert response.status_code == 201, response.text
    return response.json()


def _line(product: dict, quantity: int) -> dict:
    return {"product_id": product["id"], "quantity": quantity}


async def _step(client, transfer_id: str, step: str, *, branch=None, json=None):
    return await client.post(f"{API}/stock-transfers/{transfer_id}/{step}", json=json, headers=_at(branch))


async def _movements(session, product_id: str, kind: str) -> list[tuple[UUID, int]]:
    rows = await session.execute(
        select(StockMovementModel.branch_id, StockMovementModel.quantity_delta)
        .where(StockMovementModel.product_id == UUID(product_id), StockMovementModel.movement_type == kind)
        .order_by(StockMovementModel.created_at)
    )
    return [tuple(row) for row in rows.all()]


# --- La función y los permisos --------------------------------------------------------------


async def test_without_the_feature_nobody_creates_a_transfer(client, db_session):
    centro = await _other_branch(db_session)
    product = await _product(client, stock=5)

    response = await _create(client, centro, [_line(product, 2)])

    assert response.status_code == 403
    assert "Multi-sucursal" in response.json()["detail"]
    assert await db_session.scalar(select(func.count(StockTransferModel.id))) == 0


async def test_a_cashier_without_the_grant_sees_nothing(client, db_session, released):
    await _grant(db_session)
    cashier = await _user(db_session)
    _act_as(cashier)

    assert (await client.get(f"{API}/stock-transfers")).status_code == 403
    assert (await client.get(f"{API}/stock-transfers/summary")).status_code == 403


# --- Enviar y recibir con lotes ---------------------------------------------------------------


async def test_send_and_receive_moves_stock_with_its_lots_and_records_the_difference(client, db_session, released):
    await _grant(db_session)
    principal = await _primary(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=0)
    await _add(client, product["id"], 3, expires_on=SOON)
    await _add(client, product["id"], 4, expires_on=LATER)
    await _add(client, product["id"], 5)  # sin lote
    assert await _seen_stock(client, product["id"]) == 12

    draft = await _draft(client, centro, [_line(product, 9)])
    assert (draft["code"], draft["status"], draft["from_branch_id"]) == ("T-0001", "draft", str(principal))
    # El borrador no toca el stock.
    assert await _seen_stock(client, product["id"]) == 12

    sent = await _step(client, draft["id"], "send")
    assert sent.status_code == 200, sent.text
    assert sent.json()["status"] == "sent"
    # FEFO: el lote que vence antes, el siguiente, y 2 sin lote.
    assert {b["expires_on"]: b["quantity"] for b in sent.json()["items"][0]["batches"]} == {
        SOON.isoformat(): 3,
        LATER.isoformat(): 4,
    }
    assert await _seen_stock(client, product["id"]) == 3
    assert await _lots(client, product["id"]) == {}
    # En camino: ninguna de las dos lo tiene.
    assert await _seen_stock(client, product["id"], centro) == 0

    # Llegan 6: faltan 3 (2 de "sin lote" y 1 del lote que vence más tarde).
    received = await _step(
        client,
        draft["id"],
        "receive",
        branch=centro,
        json={"items": [{"product_id": product["id"], "quantity_received": 6, "reason": "damaged"}]},
    )
    assert received.status_code == 200, received.text
    item = received.json()["items"][0]
    assert (received.json()["status"], item["quantity_received"], item["difference_reason"]) == ("received", 6, "damaged")
    assert await _seen_stock(client, product["id"], centro) == 6
    assert await _lots(client, product["id"], centro) == {SOON.isoformat(): 3, LATER.isoformat(): 3}
    assert await _seen_stock(client, product["id"]) == 3

    listed = (await client.get(f"{API}/stock-transfers", params={"box": "incoming"}, headers=_at(centro))).json()
    assert [(t["code"], t["products"], t["units"], t["missing"]) for t in listed["items"]] == [("T-0001", 1, 9, 3)]
    assert received.json()["missing"] == 3
    assert await _movements(db_session, product["id"], "transfer_out") == [(principal, -9)]
    assert await _movements(db_session, product["id"], "transfer_in") == [(centro, 6)]
    # Lo que había = Principal + Centro + diferencia.
    assert 3 + 6 + 3 == 12


async def test_repeating_a_step_never_moves_stock_twice(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=10)
    draft = await _draft(client, centro, [_line(product, 4)])

    for _ in range(2):
        assert (await _step(client, draft["id"], "send")).status_code == 200
    assert await _seen_stock(client, product["id"]) == 6
    for _ in range(2):
        assert (await _step(client, draft["id"], "receive", branch=centro)).status_code == 200
    assert await _seen_stock(client, product["id"], centro) == 4
    # Enviar algo ya recibido tampoco hace nada.
    assert (await _step(client, draft["id"], "send")).json()["status"] == "received"
    assert await _seen_stock(client, product["id"]) == 6
    # Cancelar lo recibido no se puede.
    assert (await _step(client, draft["id"], "cancel")).status_code == 409


async def test_a_double_tap_on_create_returns_the_same_draft(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=3)
    key = uuid4().hex

    first = await _create(client, centro, [_line(product, 1)], client_key=key)
    second = await _create(client, centro, [_line(product, 1)], client_key=key)

    assert first.status_code == 201 and second.status_code == 201
    assert first.json()["id"] == second.json()["id"]
    assert await db_session.scalar(select(func.count(StockTransferModel.id))) == 1


async def test_if_one_product_is_short_nothing_leaves(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    plenty = await _product(client, stock=10)
    short = await _product(client, stock=1)
    draft = await _draft(client, centro, [_line(plenty, 5), _line(short, 3)])

    response = await _step(client, draft["id"], "send")

    assert response.status_code == 409
    assert response.json()["stock_conflicts"][0]["product_id"] == short["id"]
    assert await _seen_stock(client, plenty["id"]) == 10
    assert await _seen_stock(client, short["id"]) == 1
    assert await _movements(db_session, plenty["id"], "transfer_out") == []
    detail = await client.get(f"{API}/stock-transfers/{draft['id']}")
    assert detail.json()["status"] == "draft"


async def test_less_received_needs_a_reason_and_never_more_than_sent(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=5)
    draft = await _draft(client, centro, [_line(product, 5)])
    await _step(client, draft["id"], "send")

    no_reason = await _step(
        client, draft["id"], "receive", branch=centro, json={"items": [{"product_id": product["id"], "quantity_received": 4}]}
    )
    too_much = await _step(
        client, draft["id"], "receive", branch=centro, json={"items": [{"product_id": product["id"], "quantity_received": 6}]}
    )

    assert no_reason.status_code == 400 and "por qué" in no_reason.json()["detail"]
    assert too_much.status_code == 400
    assert await _seen_stock(client, product["id"], centro) == 0


# --- Cancelar ----------------------------------------------------------------------------------


async def test_cancelling_a_sent_transfer_returns_stock_to_the_same_lots(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=0)
    await _add(client, product["id"], 2, expires_on=SOON)
    await _add(client, product["id"], 3)
    draft = await _draft(client, centro, [_line(product, 4)])
    await _step(client, draft["id"], "send")
    assert await _lots(client, product["id"]) == {}

    for _ in range(2):
        cancelled = await _step(client, draft["id"], "cancel")
        assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    assert await _seen_stock(client, product["id"]) == 5
    assert await _lots(client, product["id"]) == {SOON.isoformat(): 2}
    assert await _seen_stock(client, product["id"], centro) == 0
    # Lo cancelado no se recibe.
    assert (await _step(client, draft["id"], "receive", branch=centro)).status_code == 409


async def test_a_draft_is_edited_or_cancelled_without_touching_stock(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=5)
    draft = await _draft(client, centro, [_line(product, 1)])

    edited = await client.put(
        f"{API}/stock-transfers/{draft['id']}", json={"items": [_line(product, 3)], "note": "Para el sábado"}
    )
    assert edited.status_code == 200, edited.text
    assert (edited.json()["units"], edited.json()["note"]) == (3, "Para el sábado")
    assert (await _step(client, draft["id"], "cancel")).json()["status"] == "cancelled"
    assert await _seen_stock(client, product["id"]) == 5
    # Lo enviado o cancelado no se edita.
    assert (await client.put(f"{API}/stock-transfers/{draft['id']}", json={"items": [_line(product, 2)]})).status_code == 409


# --- Reglas del documento -------------------------------------------------------------------


async def test_draft_rules(client, db_session, released):
    await _grant(db_session)
    principal = await _primary(db_session)
    closed = await _other_branch(db_session, is_active=False)
    product = await _product(client, stock=5)

    same = await _create(client, principal, [_line(product, 1)])
    to_closed = await _create(client, closed, [_line(product, 1)])
    repeated = await _create(client, closed, [_line(product, 1), _line(product, 2)])
    unknown = await _create(client, closed, [{"product_id": str(uuid4()), "quantity": 1}])

    assert same.status_code == 400
    assert to_closed.status_code == 409 and "desactivada" in to_closed.json()["detail"]
    assert repeated.status_code == 400
    assert unknown.status_code in (404, 409)


async def test_numbers_are_correlative_per_store(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=5)

    codes = [(await _draft(client, centro, [_line(product, 1)]))["code"] for _ in range(3)]

    assert codes == ["T-0001", "T-0002", "T-0003"]


# --- Por sucursal -------------------------------------------------------------------------------


async def test_a_manager_sends_from_their_branch_and_only_the_destination_receives(client, db_session, released):
    await _grant(db_session)
    principal = await _primary(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=0)
    await _add(client, product["id"], 6, branch=centro)
    manager = await _manager_in(client, db_session, centro)

    _act_as(manager)
    draft = await _draft(client, principal, [_line(product, 2)], branch=centro)
    assert (await _step(client, draft["id"], "send", branch=centro)).status_code == 200
    # El Encargado de Centro no recibe en la Principal (no trabaja ahí).
    assert (await _step(client, draft["id"], "receive", branch=centro)).status_code == 403
    # Y no ve lo de la Principal: no puede pedir su sucursal.
    assert (await client.get(f"{API}/stock-transfers", headers=_at(principal))).status_code in (403, 409)

    from src.presentation import dependencies

    _act_as(dependencies.DEV_USER_ID)
    incoming = await client.get(f"{API}/stock-transfers", params={"box": "incoming"}, headers=_at(principal))
    assert [t["code"] for t in incoming.json()["items"]] == [draft["code"]]
    summary = await client.get(f"{API}/stock-transfers/summary", headers=_at(principal))
    assert summary.json() == {"incoming": 1, "outgoing": 0, "drafts": 0, "can_send": True, "branch_read_only": False}
    assert (await _step(client, draft["id"], "receive", branch=principal)).status_code == 200
    assert await _seen_stock(client, product["id"]) == 2
    assert await _seen_stock(client, product["id"], centro) == 4


async def test_a_cashier_with_the_grant_receives_in_their_branch(client, db_session, released):
    await _grant(db_session)
    principal = await _primary(db_session)
    product = await _product(client, stock=4)
    centro = await _other_branch(db_session)
    draft = await _draft(client, centro, [_line(product, 4)])
    await _step(client, draft["id"], "send")
    store = await db_session.get(StoreModel, STORE_ID)
    store.cashier_permissions = ["transfers.receive"]
    await db_session.commit()
    cashier = await _user(db_session)
    assert (await client.put(f"{API}/users/{cashier}/branches", json={"branch_ids": [str(centro)]})).status_code == 200

    _act_as(cashier)
    assert (await _step(client, draft["id"], "cancel", branch=centro)).status_code == 403
    received = await _step(client, draft["id"], "receive", branch=centro)

    assert received.status_code == 200, received.text
    assert await _seen_stock(client, product["id"], centro) == 4
    assert principal != centro


async def test_without_the_feature_what_is_on_the_way_still_arrives_or_returns(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=6)
    first = await _draft(client, centro, [_line(product, 2)])
    second = await _draft(client, centro, [_line(product, 3)])
    await _step(client, first["id"], "send")
    await _step(client, second["id"], "send")
    feature = await db_session.scalar(select(StoreFeatureModel).where(StoreFeatureModel.store_id == STORE_ID))
    feature.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()

    assert (await _create(client, centro, [_line(product, 1)])).status_code == 403
    assert (await _step(client, first["id"], "receive", branch=centro)).status_code == 200
    assert (await _step(client, second["id"], "cancel")).status_code == 200
    assert await _seen_stock(client, product["id"]) == 4
    assert await _seen_stock(client, product["id"], centro) == 2


# --- Protecciones ---------------------------------------------------------------------------------


async def test_a_branch_with_transfers_on_the_way_cannot_be_deactivated(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=3)
    draft = await _draft(client, centro, [_line(product, 3)])
    await _step(client, draft["id"], "send")

    response = await client.post(f"{API}/branches/{centro}/deactivate")

    assert response.status_code == 409
    assert "transferencias" in response.json()["detail"]


async def test_a_product_on_the_way_cannot_be_deleted(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=3)
    draft = await _draft(client, centro, [_line(product, 3)])
    await _step(client, draft["id"], "send")

    blocked = await client.delete(f"{API}/products/{product['id']}")
    assert blocked.status_code == 409
    await _step(client, draft["id"], "receive", branch=centro)
    assert (await client.delete(f"{API}/products/{product['id']}")).status_code == 204


async def test_a_sale_and_a_transfer_share_the_same_stock(client, db_session, released):
    """Lo enviado ya no se vende en el origen, y en el destino se vende lo recibido."""
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=5)
    draft = await _draft(client, centro, [_line(product, 4)])
    await _step(client, draft["id"], "send")
    await _open_day(client)
    assert (await _sell(client, product["id"], 2)).status_code == 409
    await _step(client, draft["id"], "receive", branch=centro)
    await _open_day(client, centro)

    assert (await _sell(client, product["id"], 4, centro)).status_code == 201
    assert await _seen_stock(client, product["id"], centro) == 0


async def test_lots_in_a_branch_never_exceed_its_stock(client, db_session, released):
    await _grant(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=0)
    await _add(client, product["id"], 5, expires_on=SOON)
    draft = await _draft(client, centro, [_line(product, 5)])
    await _step(client, draft["id"], "send")
    await _step(
        client,
        draft["id"],
        "receive",
        branch=centro,
        json={"items": [{"product_id": product["id"], "quantity_received": 2, "reason": "missing"}]},
    )

    lots = await db_session.scalar(
        select(func.coalesce(func.sum(ProductBatchModel.quantity_remaining), 0)).where(
            ProductBatchModel.product_id == UUID(product["id"]), ProductBatchModel.branch_id == centro
        )
    )
    assert lots == 2 == await _seen_stock(client, product["id"], centro)


@pytest.mark.skipif(
    __import__("tests.conftest", fromlist=["IS_SQLITE"]).IS_SQLITE, reason="el bloqueo de fila es de Postgres"
)
async def test_two_sends_at_once_move_the_stock_once(client, db_session, released):
    """Dos toques a la vez (dos pestañas o un reintento): la transferencia bloqueada deja
    pasar uno; el otro espera y la encuentra enviada."""
    import asyncio

    from sqlalchemy.ext.asyncio import async_sessionmaker

    from src.application.use_cases.transfers.manage_transfers import Actor, ManageTransfersUseCase
    from src.infrastructure.database.repositories.branch_repository import BranchRepository
    from src.infrastructure.database.repositories.product_repository import ProductRepository
    from src.infrastructure.database.repositories.stock_transfer_repository import StockTransferRepository
    from src.presentation import dependencies

    await _grant(db_session)
    principal = await _primary(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=10)
    draft = await _draft(client, centro, [_line(product, 4)])
    await db_session.commit()

    factory = async_sessionmaker(db_session.bind, expire_on_commit=False)
    actor = Actor(user_id=dependencies.DEV_USER_ID, branch_id=principal, branch_ids=None)
    first_inside = asyncio.Event()

    async def send(hold: bool) -> str:
        async with factory() as session:
            repo = StockTransferRepository(session)
            if hold:
                original = repo.save_sent_batches

                async def save_and_wait(*args, **kwargs):
                    await original(*args, **kwargs)
                    first_inside.set()
                    await asyncio.sleep(0.3)

                repo.save_sent_batches = save_and_wait
            else:
                await asyncio.wait_for(first_inside.wait(), 10)
            use_case = ManageTransfersUseCase(repo, BranchRepository(session), ProductRepository(session))
            result = await use_case.send(STORE_ID, actor, UUID(draft["id"]))
            await session.commit()
            return result.status.value

    assert await asyncio.gather(send(True), send(False)) == ["sent", "sent"]
    db_session.expire_all()
    assert await _seen_stock(client, product["id"]) == 6
    assert await _movements(db_session, product["id"], "transfer_out") == [(principal, -4)]
