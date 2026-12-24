"""Revisión diaria del cobro (plan de sucursales §14.12.8, Fase 5f). Solo lee.

Busca lo que se cobraría distinto de lo que el admin espera: sucursales o complementos que no
se cobran, tiendas que pagan sin plan vigente o sin fecha de cobro, y cargos o pagos de la
cuenta (5b) que no cuadran. Si algo aparece **solo avisa** (log y `problems`); no corrige
nada: cada caso lo decide el admin desde la ficha.

- Las revisiones de la cuenta son SQL (como la conciliación de stock).
- Las de plan, sucursales y complementos usan las mismas reglas del dominio que el cobro
  (plan vigente, `resolve_feature`), así no hay una segunda copia de la cuenta.
- Solo ids en el informe, nunca nombres ni correos.

Lo usan el trabajo diario (`scheduler.py`) y `python -m scripts.reconcile_billing`.
"""

import json
from collections import Counter
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select

from src.domain.entities.features import CATALOG_BY_KEY, StoreFeature, plan_limits, resolve_feature
from src.infrastructure.database.models import (
    BranchModel,
    FeaturePriceModel,
    PlanModel,
    StoreFeatureModel,
    StoreModel,
)
from src.infrastructure.database.reconciliation import SAMPLE_SIZE, log_report, run_checks

MULTI_BRANCH = "multi_branch"
# Se informa pero no es un problema (no suma a `problems`).
INFO_FREE_EXTRA = "free_extra_branches_by_manual_grant"

# nombre → SQL que devuelve los ids (de cargos, pagos o tiendas) con el problema.
SQL_CHECKS: dict[str, str] = {
    # Un cargo vigente cuyo monto no es la suma de sus líneas guardadas.
    "charge_lines_mismatch": (
        "SELECT c.id FROM billing_charges c WHERE c.status = 'active' "
        "AND EXISTS (SELECT 1 FROM billing_charge_lines l WHERE l.charge_id = c.id) "
        "AND ABS(c.amount - (SELECT SUM(l.amount) FROM billing_charge_lines l WHERE l.charge_id = c.id)) > 0.004"
    ),
    # Un pago de la cuenta (5b), confirmado y no anulado, que no dejó ningún mes cargado.
    "ledger_payment_without_months": (
        "SELECT p.id FROM billing_payments p WHERE p.in_ledger AND p.voided_at IS NULL "
        "AND p.status = 'confirmed' AND NOT EXISTS "
        "(SELECT 1 FROM billing_charges c WHERE c.source_payment_id = p.id AND c.status = 'active')"
    ),
    # Una tienda que paga (activa o por pagar) sin próxima fecha de cobro: nunca vencería.
    "paying_store_without_billing_date": (
        "SELECT s.id FROM stores s WHERE s.subscription_status IN ('active', 'past_due') "
        "AND NOT s.billing_exempt AND s.next_billing_date IS NULL AND s.access_status <> 'archived'"
    ),
}


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _features(value) -> set[str]:
    if isinstance(value, str):
        value = json.loads(value or "[]")
    return set(value or [])


async def _current_plans(conn, now: datetime) -> dict[str, Any]:
    """La versión vigente de cada plan (como `PlanRepository.current`)."""
    rows = (
        await conn.execute(
            select(
                PlanModel.code,
                PlanModel.features,
                PlanModel.branches_included,
                PlanModel.branches_max,
                PlanModel.extra_branch_price,
                PlanModel.effective_from,
            ).order_by(PlanModel.effective_from.asc())
        )
    ).all()
    plans: dict[str, Any] = {}
    for row in rows:
        if _aware(row.effective_from) <= now:
            plans[row.code] = row
    return plans


async def plan_checks(conn, now: datetime | None = None) -> dict[str, list[str]]:
    """Las revisiones que dependen del plan vigente, de las sucursales y de los complementos."""
    now = now or datetime.now(UTC)
    plans = await _current_plans(conn, now)
    stores = (
        await conn.execute(
            select(StoreModel.id, StoreModel.plan_code, StoreModel.custom_price, StoreModel.billing_exempt).where(
                StoreModel.access_status != "archived"
            )
        )
    ).all()
    active = Counter(
        {
            store_id: count
            for store_id, count in (
                await conn.execute(
                    select(BranchModel.store_id, func.count()).where(BranchModel.is_active.is_(True)).group_by(BranchModel.store_id)
                )
            ).all()
        }
    )
    prices = {key for (key,) in (await conn.execute(select(FeaturePriceModel.feature_key))).all()}
    rows_by_store: dict[Any, list[StoreFeature]] = {}
    for r in (
        await conn.execute(
            select(
                StoreFeatureModel.store_id,
                StoreFeatureModel.feature,
                StoreFeatureModel.enabled,
                StoreFeatureModel.limit_value,
                StoreFeatureModel.expires_at,
                StoreFeatureModel.charged,
            )
        )
    ).all():
        rows_by_store.setdefault(r.store_id, []).append(
            StoreFeature(
                store_id=r.store_id,
                feature=r.feature,
                enabled=bool(r.enabled),
                limit_value=r.limit_value,
                expires_at=_aware(r.expires_at),
                charged=bool(r.charged),
            )
        )

    found: dict[str, list[str]] = {
        "store_without_current_plan": [],
        "extra_branches_not_charged": [],
        "branches_over_cap": [],
        "charged_addon_without_price": [],
        "charged_addon_in_plan": [],
        "charged_addon_on_special_price": [],
        INFO_FREE_EXTRA: [],
    }
    for store in stores:
        sid = str(store.id)
        plan = plans.get(store.plan_code)
        special = bool(store.billing_exempt) or store.custom_price is not None
        branches = max(1, active.get(store.id, 0))
        rows = rows_by_store.get(store.id, [])
        in_plan = _features(plan.features) if plan is not None else set()

        # Sin plan vigente (ni precio especial ni exenta): el cobro no tendría monto.
        if plan is None and not special:
            found["store_without_current_plan"].append(sid)

        # Más sucursales activas que el tope que le corresponde hoy (plan o fila manual).
        multi = resolve_feature(
            CATALOG_BY_KEY[MULTI_BRANCH],
            in_plan,
            next((r for r in rows if r.feature == MULTI_BRANCH), None),
            True,
            now,
            plan_limits(plan).get(MULTI_BRANCH) if plan is not None else None,
        )
        cap = multi.limit if multi.entitled else 1
        if cap is not None and branches > cap:
            found["branches_over_cap"].append(sid)

        # Sucursales extra que no se cobran. Si el plan trae sucursales sin precio de extra es
        # un plan mal armado (problema). Si las da una fila manual sin cobrar es un regalo o una
        # prueba que decidió el admin: solo se informa, no cuenta como problema.
        extra = plan is not None and not special and branches > plan.branches_included and plan.extra_branch_price is None
        if extra and MULTI_BRANCH in in_plan:
            found["extra_branches_not_charged"].append(sid)
        elif extra and multi.manual is not None and multi.entitled:
            found[INFO_FREE_EXTRA].append(sid)

        # Complementos marcados como cobrados que el cobro salta (5d).
        for row in rows:
            if not (row.charged and row.enabled and row.in_effect(now)):
                continue
            if row.feature not in prices:
                found["charged_addon_without_price"].append(sid)
            elif row.feature in in_plan:
                found["charged_addon_in_plan"].append(sid)
            elif special:
                found["charged_addon_on_special_price"].append(sid)
    return found


async def reconcile_billing(conn, now: datetime | None = None) -> dict[str, Any]:
    """Corre todas las revisiones con una conexión o sesión async. `problems` = 0 si todo cuadra."""
    report = await run_checks(
        conn,
        SQL_CHECKS,
        "SELECT COUNT(*) FROM stores WHERE NOT billing_exempt AND access_status <> 'archived'",
        "paying_stores",
    )
    report["info"] = {}
    for name, ids in (await plan_checks(conn, now)).items():
        unique = sorted(set(ids))
        entry = {"count": len(unique), "sample": unique[:SAMPLE_SIZE]}
        if name == INFO_FREE_EXTRA:
            report["info"][name] = entry
            continue
        report["checks"][name] = entry
        report["problems"] += len(unique)
    return report


async def run_daily_billing_reconciliation(session) -> int:
    """Trabajo del scheduler: deja una línea en el log y devuelve cuántos problemas hay."""
    return log_report("billing_reconciliation", await reconcile_billing(session))
