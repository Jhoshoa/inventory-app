"""Planes y precios (PLAN de plataforma §6.6) y pagos del periodo con CSV."""

import re
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from src.config.settings import settings
from src.infrastructure.database.models import (
    BillingAuditLogModel,
    BillingPaymentModel,
    PlanModel,
    StoreModel,
    UserModel,
)
from src.main import app
from src.presentation import dependencies
from tests.people import person

NOW = datetime.now(UTC)
STAFF_ID = UUID(int=8001)
STAFF_STORE = UUID(int=8000)
A, B, EXEMPT, CUSTOM = (UUID(int=8100 + i) for i in range(4))


@pytest.fixture(autouse=True)
def _switch_on(monkeypatch):
    monkeypatch.setattr(settings, "READ_ONLY_MODE_ENABLED", True)


@pytest.fixture
async def world(db_session):
    s = db_session
    s.add(StoreModel(id=STAFF_STORE, name="Tienda del admin", billing_exempt=True))
    for store_id, name in [(A, "Bazar Uno"), (B, "Bazar Dos")]:
        s.add(StoreModel(id=store_id, name=name, subscription_status="active", next_billing_date=NOW + timedelta(days=20)))
    s.add(StoreModel(id=EXEMPT, name="Gratis", billing_exempt=True, subscription_status="active"))
    s.add(StoreModel(id=CUSTOM, name="Especial", subscription_status="active", next_billing_date=NOW + timedelta(days=20),
                     custom_price=Decimal("50.00"), custom_price_reason="Cliente fundador"))
    s.add_all(person(id=STAFF_ID, email="staff@platform.dev", role="owner", store_id=STAFF_STORE, is_active=True,
                    platform_role="admin"))
    await s.commit()

    async def as_staff():
        return {"id": STAFF_ID, "email": "staff@platform.dev", "store_id": STAFF_STORE}

    app.dependency_overrides[dependencies.get_current_user] = as_staff

    async def set_role(role):
        user = await s.get(UserModel, STAFF_ID)
        user.platform_role = role
        await s.commit()

    return set_role


async def _price(client, store_id):
    return (await client.get(f"/api/v1/platform/stores/{store_id}")).json()["monthly_amount"]


async def test_plans_list_with_store_counts(client, world):
    body = (await client.get("/api/v1/platform/plans")).json()

    standard, multi = body["items"]
    assert (standard["code"], standard["monthly_price"], standard["is_public"]) == ("standard", "70.00", True)
    assert (multi["code"], multi["monthly_price"], multi["extra_branch_price"], multi["is_public"]) == (
        "multi_branch", "100.00", "25.00", False,
    )
    # Incluye la tienda de Dev de los tests y la del admin.
    assert standard["stores"] == 6
    assert standard["custom_price_stores"] == 1
    assert standard["plan_price_stores"] == 3  # sin la exenta, la del admin ni la especial
    assert len(standard["history"]) == 1


async def test_effective_price_is_custom_then_plan_and_none_when_exempt(client, world):
    assert await _price(client, A) == "70.00"
    assert await _price(client, CUSTOM) == "50.00"
    assert await _price(client, EXEMPT) is None
    detail = (await client.get(f"/api/v1/platform/stores/{CUSTOM}")).json()
    assert detail["plan_name"] == "Estándar"
    assert detail["custom_price_reason"] == "Cliente fundador"


async def test_price_change_applies_from_now_and_keeps_history(client, world, db_session):
    response = await client.put("/api/v1/platform/plans/standard", json={"monthly_price": "80", "reason": "Ajuste 2027"})

    assert response.status_code == 200
    assert response.json()["changed"] is True
    assert response.json()["kept_stores"] == 0
    assert await _price(client, A) == "80.00"
    assert await _price(client, CUSTOM) == "50.00"  # el especial no cambia
    rows = (await db_session.execute(select(PlanModel).where(PlanModel.code == "standard"))).scalars().all()
    assert sorted(str(r.monthly_price) for r in rows) == ["70.00", "80.00"]
    plans = (await client.get("/api/v1/platform/plans")).json()["items"]
    assert [h["monthly_price"] for h in plans[0]["history"]] == ["80.00", "70.00"]

    audit = (await client.get("/api/v1/platform/audit")).json()["items"][0]
    assert audit["action"] == "plan.updated"
    assert audit["before"] == {"code": "standard", "monthly_price": "70.00"}
    assert audit["after"] == {"code": "standard", "monthly_price": "80.00"}


async def test_keep_current_prices_only_for_existing_paying_stores(client, world, db_session):
    response = await client.put(
        "/api/v1/platform/plans/standard",
        json={"monthly_price": "90", "keep_current_prices": True, "reason": "Precio nuevo para nuevas"},
    )

    assert response.json()["kept_stores"] == 3  # Dev Store, Bazar Uno y Bazar Dos
    assert await _price(client, A) == "70.00"
    assert await _price(client, CUSTOM) == "50.00"
    assert await _price(client, EXEMPT) is None
    exempt = await db_session.get(StoreModel, EXEMPT)
    await db_session.refresh(exempt)
    assert exempt.custom_price is None

    db_session.add(StoreModel(id=uuid4(), name="Nueva", subscription_status="trial"))
    await db_session.commit()
    nueva = next(i for i in (await client.get("/api/v1/platform/stores", params={"q": "Nueva"})).json()["items"])
    assert nueva["monthly_amount"] == "90.00"


async def test_same_values_is_a_no_op(client, world, db_session):
    response = await client.put("/api/v1/platform/plans/standard", json={"monthly_price": "70.00", "reason": "Nada"})
    assert response.json()["changed"] is False
    rows = (await db_session.execute(select(PlanModel).where(PlanModel.code == "standard"))).scalars().all()
    assert len(rows) == 1


async def test_only_admin_changes_plans(client, world):
    await world("billing")
    assert (await client.put("/api/v1/platform/plans/standard", json={"monthly_price": "1", "reason": "x" * 5})).status_code == 403
    assert (await client.get("/api/v1/platform/plans")).status_code == 200
    await world("admin")
    assert (await client.put("/api/v1/platform/plans/nope", json={"monthly_price": "1", "reason": "x" * 5})).status_code == 404


async def test_store_plan_and_custom_price(client, world, db_session):
    url = f"/api/v1/platform/stores/{A}/plan"
    set_custom = await client.patch(url, json={"custom_price": "55.5", "reason": "Descuento acordado"})
    assert set_custom.status_code == 200
    assert set_custom.json()["custom_price"] == "55.50"
    assert await _price(client, A) == "55.50"

    to_multi = await client.patch(url, json={"plan_code": "multi_branch", "custom_price": None, "reason": "Abre sucursal"})
    assert to_multi.json()["plan_code"] == "multi_branch"
    assert await _price(client, A) == "100.00"
    multi = (await client.get("/api/v1/platform/stores", params={"plan": "multi_branch"})).json()["items"]
    assert [i["name"] for i in multi] == ["Bazar Uno"]

    assert (await client.patch(url, json={"plan_code": "gold", "reason": "x" * 5})).status_code == 400
    again = await client.patch(url, json={"plan_code": "multi_branch", "reason": "Igual"})
    assert again.json()["changed"] is False

    actions = [e["action"] for e in (await client.get("/api/v1/platform/audit")).json()["items"]]
    assert actions[:2] == ["store.plan_changed", "store.plan_changed"]
    entries = (await db_session.execute(select(BillingAuditLogModel).where(BillingAuditLogModel.store_id == A))).scalars().all()
    assert {e.reason for e in entries} == {"plan_changed"}


async def test_exempt_still_works_through_the_same_endpoint(client, world):
    response = await client.patch(f"/api/v1/platform/stores/{B}/plan", json={"billing_exempt": True, "reason": "Socio"})
    assert response.json()["billing_exempt"] is True
    assert await _price(client, B) is None
    actions = [e["action"] for e in (await client.get("/api/v1/platform/audit")).json()["items"]]
    assert actions[0] == "store.exempt_changed"


async def test_owner_history_says_plan_updated_without_the_price(client, world):
    await client.patch(f"/api/v1/platform/stores/{dependencies.DEV_STORE_ID}/plan", json={"custom_price": "4321.98", "reason": "Secreto"})

    async def as_owner():
        return {"id": dependencies.DEV_USER_ID, "email": "dev@local.dev", "store_id": dependencies.DEV_STORE_ID}

    app.dependency_overrides[dependencies.get_current_user] = as_owner
    response = await client.get("/api/v1/billing/history")
    item = response.json()["items"][0]
    assert item["kind"] == "plan_updated"
    assert item["details"] == {}
    # Las fechas se quitan antes de buscar: sus segundos y microsegundos pueden
    # contener cualquier número (antes "33" y luego "4321" chocaron con ellas).
    text = re.sub(r'"\d{4}-\d{2}-\d{2}T[^"]*"', '""', response.text)
    assert "4321" not in text and "Secreto" not in text


async def test_support_cannot_change_a_store_plan(client, world):
    await world("support")
    response = await client.patch(f"/api/v1/platform/stores/{A}/plan", json={"custom_price": "1", "reason": "x" * 5})
    assert response.status_code == 403


def _pay(store_id, ref, amount, days_ago, *, status="confirmed", note=None):
    return BillingPaymentModel(
        id=uuid4(), store_id=store_id, reference=ref, amount=Decimal(amount), currency="BOB", months=1,
        paid_at=NOW - timedelta(days=days_ago), recorded_by_email="admin@platform.dev",
        created_at=NOW - timedelta(days=days_ago), status=status, method="qr", internal_note=note,
    )


async def test_payments_of_a_period_with_totals_and_csv(client, world, db_session):
    db_session.add_all([
        _pay(A, "QR-1", "70.00", 1),
        _pay(B, "=HYPERLINK(1)", "70.00", 2, note="+malo"),
        _pay(B, "QR-VOID", "999.00", 2, status="voided"),
        _pay(A, "QR-OLD", "70.00", 90),
    ])
    await db_session.commit()
    start = (NOW - timedelta(days=10)).date().isoformat()
    end = NOW.date().isoformat()

    body = (await client.get("/api/v1/platform/payments", params={"from": start, "to": end})).json()
    assert {i["reference"] for i in body["items"]} == {"QR-1", "=HYPERLINK(1)", "QR-VOID"}
    assert body["total_amount"] == "140.00"
    assert (body["confirmed_count"], body["voided_count"]) == (2, 1)
    assert body["items"][0]["store_name"] in {"Bazar Uno", "Bazar Dos"}

    csv = await client.get("/api/v1/platform/payments", params={"from": start, "to": end, "format": "csv"})
    assert csv.status_code == 200
    assert csv.headers["content-type"].startswith("text/csv")
    assert csv.headers["content-disposition"] == f'attachment; filename="pagos-{start}-a-{end}.csv"'
    text = csv.content.decode("utf-8")
    assert text.startswith("\ufeffFecha,Tienda,Referencia")
    assert "'=HYPERLINK(1)" in text and "'+malo" in text  # sin fórmulas para Excel
    assert "Anulado" in text and "QR-OLD" not in text


async def test_payments_period_validation(client, world):
    assert (await client.get("/api/v1/platform/payments", params={"from": "2026-12-10", "to": "2026-12-01"})).status_code == 400
    assert (await client.get("/api/v1/platform/payments", params={"from": "2024-01-01", "to": "2026-12-01"})).status_code == 400
    assert (await client.get("/api/v1/platform/payments")).status_code == 200


async def test_payment_totals_are_exact_even_when_the_list_is_cut(client, world, db_session, monkeypatch):
    from src.presentation.api.v1 import platform as platform_api

    monkeypatch.setattr(platform_api, "PAYMENT_LIST_LIMIT", 2)
    monkeypatch.setattr(platform_api, "PAYMENT_CSV_LIMIT", 3)
    db_session.add_all([_pay(A, f"QR-{i}", "10.00", 1) for i in range(3)] + [_pay(B, "QR-V", "99.00", 1, status="voided")])
    await db_session.commit()
    params = {"from": (NOW - timedelta(days=5)).date().isoformat(), "to": NOW.date().isoformat()}

    body = (await client.get("/api/v1/platform/payments", params=params)).json()
    assert len(body["items"]) == 2
    assert body["truncated"] is True
    assert (body["total_amount"], body["confirmed_count"], body["voided_count"]) == ("30.00", 3, 1)

    too_many = await client.get("/api/v1/platform/payments", params={**params, "format": "csv"})
    assert too_many.status_code == 400
    assert "más de 3 pagos" in too_many.json()["detail"]
