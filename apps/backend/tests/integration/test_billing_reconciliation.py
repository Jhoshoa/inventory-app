"""Fase 5f (plan de sucursales §14.12.8): la revisión diaria del cobro avisa lo que se
cobraría distinto de lo esperado, sin cambiar nada."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import update

from src.infrastructure.database.billing_reconciliation import reconcile_billing
from src.infrastructure.database.models import (
    BillingChargeLineModel,
    BillingChargeModel,
    BillingPaymentModel,
    FeaturePriceModel,
    PlanModel,
    StoreFeatureModel,
    StoreModel,
)
from tests.integration.test_billing_5b import _active
from tests.integration.test_memberships import OWNER_ID, STORE_ID, _other_branch

NOW = datetime.now(UTC)


def _count(report, name) -> int:
    return report["checks"][name]["count"]


async def _store(session, **values):
    await session.execute(update(StoreModel).where(StoreModel.id == STORE_ID).values(**values))
    await session.commit()


async def _feature(session, key="consolidated_reports", **values):
    row = {"id": uuid4(), "store_id": STORE_ID, "feature": key, "enabled": True, "source": "manual",
           "granted_at": NOW, "charged": True, **values}
    await session.execute(StoreFeatureModel.__table__.insert().values(**row))
    await session.commit()


async def _price(session, key="consolidated_reports", amount="20.00"):
    session.add(FeaturePriceModel(feature_key=key, monthly_price=Decimal(amount), updated_at=NOW, updated_by_email="a@b.c"))
    await session.commit()


async def test_a_normal_store_has_nothing_to_report(db_session):
    await _active(db_session)

    report = await reconcile_billing(db_session)

    assert report["problems"] == 0, report
    assert report["paying_stores"] >= 1


async def test_more_branches_than_the_plan_allows(db_session):
    await _active(db_session)  # Estándar: 1 sucursal
    await _other_branch(db_session)
    await _other_branch(db_session, is_active=False)  # inactiva: no cuenta

    report = await reconcile_billing(db_session)

    assert _count(report, "branches_over_cap") == 1
    assert report["checks"]["branches_over_cap"]["sample"] == [str(STORE_ID)]
    assert _count(report, "extra_branches_not_charged") == 0


async def test_free_extra_branches_by_a_manual_grant_are_only_informed(db_session):
    await _active(db_session)
    await _other_branch(db_session)
    await _feature(db_session, "multi_branch", charged=False, limit_value=3)  # regalo o prueba del admin

    report = await reconcile_billing(db_session)

    assert report["problems"] == 0, report
    assert report["info"]["free_extra_branches_by_manual_grant"]["sample"] == [str(STORE_ID)]


async def test_a_plan_with_branches_but_no_extra_price_is_a_problem(db_session):
    await _active(db_session, "multi_branch")
    await db_session.execute(update(PlanModel).where(PlanModel.code == "multi_branch").values(extra_branch_price=None))
    await db_session.commit()
    await _other_branch(db_session)

    report = await reconcile_billing(db_session)

    assert _count(report, "extra_branches_not_charged") == 1
    assert _count(report, "branches_over_cap") == 0


async def test_a_manual_multi_branch_with_a_limit_sets_the_cap(db_session):
    await _active(db_session, "multi_branch")
    await _other_branch(db_session)
    await _other_branch(db_session)
    await _feature(db_session, "multi_branch", charged=False, limit_value=2)

    report = await reconcile_billing(db_session)

    assert _count(report, "branches_over_cap") == 1
    assert _count(report, "extra_branches_not_charged") == 0  # Multi cobra sus extras


async def test_charged_add_ons_that_the_billing_skips(db_session):
    await _active(db_session)
    await _feature(db_session)  # marcada, sin precio
    report = await reconcile_billing(db_session)
    assert _count(report, "charged_addon_without_price") == 1

    await _price(db_session)
    assert (await reconcile_billing(db_session))["problems"] == 0

    await _store(db_session, custom_price=Decimal("50.00"))
    assert _count(await reconcile_billing(db_session), "charged_addon_on_special_price") == 1


async def test_a_charged_add_on_the_plan_already_has_and_an_expired_one(db_session):
    await _active(db_session, "multi_branch")
    await _price(db_session, "transfers")
    await _feature(db_session, "transfers")
    await _feature(db_session, "consolidated_reports", expires_at=NOW - timedelta(days=1))

    report = await reconcile_billing(db_session)

    assert _count(report, "charged_addon_in_plan") == 1
    assert _count(report, "charged_addon_without_price") == 0  # la vencida no cuenta


async def test_a_paying_store_without_plan_or_billing_date(db_session):
    await _store(db_session, subscription_status="active", next_billing_date=None, plan_code="viejo")

    report = await reconcile_billing(db_session)

    assert _count(report, "paying_store_without_billing_date") == 1
    assert _count(report, "store_without_current_plan") == 1


@pytest.mark.parametrize("line_amount", ["70.00", "69.00"])
async def test_charge_lines_and_ledger_payments(db_session, line_amount):
    await _active(db_session)
    payment_id, charge_id = uuid4(), uuid4()
    db_session.add(BillingPaymentModel(id=payment_id, store_id=STORE_ID, reference=f"QR-REC-{line_amount}", amount=Decimal("70"),
                                       months=1, method="qr", paid_at=NOW, created_at=NOW, in_ledger=True,
                                       recorded_by=OWNER_ID, recorded_by_email="a@b.c"))
    await db_session.flush()
    db_session.add(BillingChargeModel(id=charge_id, store_id=STORE_ID, kind="period", concept="Mes", amount=Decimal("70.00"),
                                      created_by_email="a@b.c", created_at=NOW, source_payment_id=payment_id,
                                      period_start=NOW, period_end=NOW + timedelta(days=30)))
    await db_session.flush()
    db_session.add(BillingChargeLineModel(id=uuid4(), charge_id=charge_id, position=0, kind="plan", concept="Plan Estándar",
                                          quantity=1, unit_price=Decimal(line_amount), amount=Decimal(line_amount)))
    await db_session.commit()

    report = await reconcile_billing(db_session)

    assert _count(report, "charge_lines_mismatch") == (0 if line_amount == "70.00" else 1)
    assert _count(report, "ledger_payment_without_months") == 0

    await db_session.execute(update(BillingChargeModel).where(BillingChargeModel.id == charge_id).values(status="void", voided_at=NOW))
    await db_session.commit()
    assert _count(await reconcile_billing(db_session), "ledger_payment_without_months") == 1
