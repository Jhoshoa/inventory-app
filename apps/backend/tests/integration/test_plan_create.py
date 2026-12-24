"""Planes nuevos y retirar (docs/planes-v2/PLAN.md §3.3)."""

from uuid import UUID

import pytest

from src.infrastructure.database.models import StoreModel
from src.main import app
from src.presentation import dependencies
from tests.people import person

STAFF, STAFF_STORE, SHOP = UUID(int=8501), UUID(int=8500), UUID(int=8510)


@pytest.fixture
async def staff(db_session):
    db_session.add(StoreModel(id=STAFF_STORE, name="Tienda del admin", billing_exempt=True))
    db_session.add(StoreModel(id=SHOP, name="Bazar Sofia", subscription_status="active"))
    await db_session.flush()
    db_session.add_all(person(id=STAFF, email="staff@platform.dev", role="owner", store_id=STAFF_STORE, is_active=True,
                             platform_role="admin"))
    await db_session.commit()

    async def as_staff():
        return {"id": STAFF, "email": "staff@platform.dev", "store_id": STAFF_STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_staff


def _create(client, **body):
    return client.post("/api/v1/platform/plans", json={"reason": "Nuevo plan", **body})


async def test_create_copy_assign_and_suggested_amount(client, staff):
    created = await _create(client, name="Pro Ñandú 2027", copy_from="multi_branch", monthly_price="150")
    assert created.status_code == 201, created.text
    plan = created.json()
    assert plan["code"] == "pro_nandu_2027"
    # Copia funciones y sucursal extra; el precio es el que se mandó; empieza no a la venta.
    assert plan["features"] == ["multi_branch", "transfers", "branch_manager_role", "consolidated_reports"]
    assert (plan["monthly_price"], plan["extra_branch_price"], plan["is_public"]) == ("150.00", "25.00", False)

    moved = await client.patch(f"/api/v1/platform/stores/{SHOP}/plan", json={"plan_code": "pro_nandu_2027", "reason": "Pasa a Pro"})
    assert moved.status_code == 200
    preview = (await client.get(f"/api/v1/platform/stores/{SHOP}/payment-preview", params={"months": 2})).json()
    assert preview["suggested_amount"] == "300.00"

    log = (await client.get("/api/v1/platform/audit", params={"action": "plan.created"})).json()["items"]
    assert log[0]["after"]["code"] == "pro_nandu_2027" and log[0]["after"]["copy_from"] == "multi_branch"


async def test_names_codes_and_limits(client, staff):
    assert (await _create(client, name="estándar", monthly_price="10")).status_code == 409  # nombre repetido
    first = (await _create(client, name="Básico", monthly_price="40")).json()
    assert first["code"] == "basico"
    assert (await _create(client, name="Sin precio")).status_code == 400
    assert (await _create(client, name="Cero", monthly_price="0")).status_code == 422
    assert (await _create(client, name="Raro", monthly_price="10", features=["nope"])).status_code == 400
    numeric = (await _create(client, name="2027", monthly_price="10")).json()
    assert numeric["code"] == "plan_2027"


async def test_retire_rules_and_codes_are_never_reused(client, staff):
    await _create(client, name="Temporal", monthly_price="30")
    await client.patch(f"/api/v1/platform/stores/{SHOP}/plan", json={"plan_code": "temporal", "reason": "Prueba"})

    busy = await client.post("/api/v1/platform/plans/temporal/retire", json={"reason": "Ya no"})
    assert busy.status_code == 409 and "1 tienda" in busy.json()["detail"]
    assert (await client.post("/api/v1/platform/plans/standard/retire", json={"reason": "No va"})).status_code == 409

    await client.patch(f"/api/v1/platform/stores/{SHOP}/plan", json={"plan_code": "standard", "reason": "Vuelve"})
    retired = await client.post("/api/v1/platform/plans/temporal/retire", json={"reason": "Ya no"})
    assert retired.status_code == 200 and retired.json()["retired_at"]

    # No se elige, no se edita; la lista lo muestra al final como retirado.
    assert (await client.patch(f"/api/v1/platform/stores/{SHOP}/plan", json={"plan_code": "temporal", "reason": "x" * 3})).status_code == 400
    edit = await client.put("/api/v1/platform/plans/temporal", json={"monthly_price": "5", "reason": "abc"})
    assert edit.status_code == 409, edit.text
    items = (await client.get("/api/v1/platform/plans")).json()["items"]
    assert items[-1]["code"] == "temporal" and items[-1]["retired_at"]

    # El mismo nombre se puede volver a usar, con otro código.
    again = (await _create(client, name="Temporal", monthly_price="35")).json()
    assert again["code"] == "temporal_2"
