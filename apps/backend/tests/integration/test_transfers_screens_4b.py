"""Fase 4b: lo que las pantallas de transferencias necesitan de la API.

"Stock por sucursal" del producto dice cuánto viene en camino a cada sucursal.
"""

from tests.integration.test_branch_operations_3a import _at
from tests.integration.test_memberships import _act_as, _other_branch, _primary, _user
from tests.integration.test_people_branches_3c import _manager_in
from tests.integration.test_stock_transfers_4a import _draft, _grant, _line, _product, _step, released  # noqa: F401

API = "/api/v1"


async def test_branch_stock_says_what_is_on_the_way(client, db_session, released):  # noqa: F811
    await _grant(db_session)
    principal = await _primary(db_session)
    centro = await _other_branch(db_session)
    product = await _product(client, stock=10)
    draft = await _draft(client, centro, [_line(product, 4)])

    def by_branch(response):
        return {item["branch_id"]: (item["quantity"], item["in_transit"]) for item in response.json()["items"]}

    assert by_branch(await client.get(f"{API}/branches/stock/{product['id']}"))[str(centro)] == (0, 0)
    await _step(client, draft["id"], "send")
    stock = by_branch(await client.get(f"{API}/branches/stock/{product['id']}"))
    assert stock == {str(principal): (6, 0), str(centro): (0, 4)}
    await _step(client, draft["id"], "receive", branch=centro)
    stock = by_branch(await client.get(f"{API}/branches/stock/{product['id']}", headers=_at(centro)))
    assert stock == {str(principal): (6, 0), str(centro): (4, 0)}


async def test_summary_says_who_can_send_and_destinations_are_all_active_branches(client, db_session, released):  # noqa: F811
    principal = await _primary(db_session)
    centro = await _other_branch(db_session)
    closed = await _other_branch(db_session, is_active=False)

    # Sin la función: el dueño ve el resumen, pero no puede enviar.
    summary = await client.get(f"{API}/stock-transfers/summary")
    assert summary.json() == {"incoming": 0, "outgoing": 0, "drafts": 0, "can_send": False, "branch_read_only": False}
    assert (await client.get(f"{API}/stock-transfers/destinations")).status_code == 403

    await _grant(db_session)
    assert (await client.get(f"{API}/stock-transfers/summary")).json()["can_send"] is True
    destinations = (await client.get(f"{API}/stock-transfers/destinations")).json()["items"]
    assert [d["id"] for d in destinations] == [str(centro)]
    assert str(closed) not in [d["id"] for d in destinations]

    # El Encargado de Centro envía a la Principal, aunque no la vea en Sucursales.
    manager = await _manager_in(client, db_session, centro)
    _act_as(manager)
    destinations = (await client.get(f"{API}/stock-transfers/destinations", headers=_at(centro))).json()["items"]
    assert [d["id"] for d in destinations] == [str(principal)]


async def test_a_cashier_with_the_grant_reads_but_cannot_send(client, db_session, released):  # noqa: F811
    from src.infrastructure.database.models import StoreModel
    from tests.integration.test_memberships import STORE_ID

    await _grant(db_session)
    store = await db_session.get(StoreModel, STORE_ID)
    store.cashier_permissions = ["transfers.receive"]
    await db_session.commit()
    _act_as(await _user(db_session))

    summary = await client.get(f"{API}/stock-transfers/summary")
    assert summary.status_code == 200 and summary.json()["can_send"] is False
    assert (await client.get(f"{API}/stock-transfers/destinations")).status_code == 403
