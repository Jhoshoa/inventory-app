from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID

from src.domain.repositories.store_repository import IStoreRepository


@dataclass
class BillingStatusResult:
    subscription_status: str
    access_status: str
    trial_expires_at: str | None
    days_until_trial_ends: int | None
    next_billing_date: str | None
    days_until_next_billing: int | None
    grace_days_remaining: int | None
    is_trial: bool
    is_expired: bool
    should_warn: bool
    access_level: str = "full"
    grace_ends_at: str | None = None
    read_only_since: str | None = None
    billing_exempt: bool = False
    # Fase 5a (§14.12.3): lo que paga al mes, en líneas, con la misma cuenta que la plataforma.
    plan_name: str | None = None
    monthly_amount: str | None = None
    price_source: str | None = None
    price_lines: list[dict] = field(default_factory=list)
    active_branches: int = 1
    # Fase 5b (§14.12.4): saldo (+ a favor, − debe) y los cargos por pagar, con su cuenta.
    balance: str = "0.00"
    pending_charges: list[dict] = field(default_factory=list)


class BillingStatusUseCase:
    def __init__(
        self, store_repo: IStoreRepository, plan_repo=None, promo_repo=None, branch_repo=None, charge_repo=None, addon_repo=None
    ):
        self._charges = charge_repo
        self._addons = addon_repo
        self._store_repo = store_repo
        self._plans = plan_repo
        self._promos = promo_repo
        self._branches = branch_repo

    async def _price(self, store) -> dict:
        if self._plans is None:
            return {}
        from src.application.use_cases.platform.stores import load_plans
        from src.domain.entities.promotion import quote_price

        now = datetime.now(UTC)
        plans = await load_plans(self._plans, self._promos, now)
        plan = plans.get(store.plan_code) if plans is not None else None
        active = max(1, await self._branches.count_active(store.id)) if self._branches is not None else 1
        addons = await self._addons.charged(store.id, now) if self._addons is not None else ()
        quote = quote_price(store, plan, getattr(plans, "promotions", ()), now, active, addons)
        return {
            "plan_name": plan.name if plan is not None else None,
            "monthly_amount": f"{quote.amount:.2f}" if quote.amount is not None else None,
            "price_source": quote.source,
            "price_lines": [
                {
                    "kind": line.kind,
                    "concept": line.concept,
                    "quantity": line.quantity,
                    "unit_price": f"{line.unit_price:.2f}",
                    "amount": f"{line.amount:.2f}",
                }
                for line in quote.lines
            ],
            "active_branches": active,
        }

    async def execute(self, store_id: UUID) -> BillingStatusResult:
        store = await self._store_repo.get_by_id(store_id)
        if store is None:
            return BillingStatusResult(
                subscription_status="trial",
                access_status="active",
                trial_expires_at=None,
                days_until_trial_ends=None,
                next_billing_date=None,
                days_until_next_billing=None,
                grace_days_remaining=None,
                is_trial=False,
                is_expired=False,
                should_warn=False,
            )
        access = store.access()
        return BillingStatusResult(
            subscription_status=store.subscription_status,
            access_status=store.access_status,
            trial_expires_at=store.trial_expires_at.isoformat() if store.trial_expires_at else None,
            days_until_trial_ends=store.days_until_trial_ends,
            next_billing_date=store.next_billing_date.isoformat() if store.next_billing_date else None,
            days_until_next_billing=store.days_until_next_billing,
            grace_days_remaining=store.grace_days_remaining,
            is_trial=store.subscription_status == "trial",
            is_expired=store.subscription_status == "expired",
            should_warn=store.should_warn_trial_ending,
            access_level=access.level.value,
            grace_ends_at=store.grace_deadline.isoformat() if store.grace_deadline else None,
            read_only_since=access.since.isoformat() if access.since else None,
            billing_exempt=store.billing_exempt,
            **await self._price(store),
            **await self._account(store),
        )

    async def _account(self, store) -> dict:
        if self._charges is None:
            return {}
        from src.application.use_cases.billing.account import store_ledger

        ledger = await store_ledger(self._charges, store.id)
        return {
            "balance": f"{ledger.balance:.2f}",
            "pending_charges": [
                {
                    "id": str(s.charge.id),
                    "concept": s.charge.concept,
                    "amount": f"{s.charge.amount:.2f}",
                    "remaining": f"{s.remaining:.2f}",
                    "created_at": s.charge.created_at.isoformat(),
                    "lines": [
                        {
                            "kind": ln.kind,
                            "concept": ln.concept,
                            "quantity": ln.quantity,
                            "unit_price": f"{ln.unit_price:.2f}",
                            "amount": f"{ln.amount:.2f}",
                        }
                        for ln in s.charge.lines
                    ],
                }
                for s in ledger.pending
            ],
        }
