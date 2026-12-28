import { describe, expect, it } from "vitest";
import { accountSummary, historyLine, planCard, priceRows, type BillingStatus } from "./billing";

const base: BillingStatus = {
  subscription_status: "trial",
  access_status: "active",
  trial_expires_at: "2026-11-19T23:59:00Z",
  days_until_trial_ends: 9,
  next_billing_date: null,
  days_until_next_billing: null,
  grace_days_remaining: null,
  is_trial: true,
  is_expired: false,
  should_warn: false,
};

const money = (value: string | number) => `$ ${Number(value).toFixed(2)}`;
// Lo que Google Play no deja en la app: invitar a pagar fuera de su sistema.
const PAY_WORDS = /pag(a|ar|o)\b|pide tu plan|WhatsApp/i;

describe("planCard neutral (celular)", () => {
  it("says the status of each case without asking to pay", () => {
    const cases: BillingStatus[] = [
      base,
      { ...base, subscription_status: "active", next_billing_date: "2026-12-10" },
      { ...base, subscription_status: "past_due", grace_days_remaining: 3 },
      { ...base, subscription_status: "expired", access_status: "suspended" },
      { ...base, billing_exempt: true },
    ];
    for (const billing of cases) {
      const card = planCard(billing, { neutral: true });
      expect(card.canPay).toBe(false);
      expect(`${card.headline} ${card.detail}`).not.toMatch(PAY_WORDS);
    }
    expect(planCard(base, { neutral: true })).toMatchObject({ title: "Prueba gratis", headline: "Quedan 9 días", detail: "Tu prueba termina el 19/11/2026." });
    expect(planCard({ ...base, subscription_status: "active", next_billing_date: "2026-12-10" }, { neutral: true }).headline).toBe("Al día hasta el 10/12");
    expect(planCard({ ...base, subscription_status: "past_due", grace_days_remaining: 1 }, { neutral: true }).headline).toBe("Quedan 1 día de gracia");
    expect(planCard({ ...base, subscription_status: "expired" }, { neutral: true })).toMatchObject({ title: "Suspendido", headline: "Solo consulta", tone: "danger" });
  });

  it("keeps the web texts when not neutral", () => {
    expect(planCard({ ...base, subscription_status: "expired" })).toMatchObject({ headline: "Solo puedes ver y pagar", canPay: true });
  });
});

describe("amounts and dates of the store", () => {
  it("formats prices and the account with the store's formatter", () => {
    const billing: BillingStatus = {
      ...base,
      subscription_status: "active",
      monthly_amount: "70.00",
      price_lines: [
        { kind: "plan", concept: "Plan Tienda", quantity: 1, unit_price: "50.00", amount: "50.00" },
        { kind: "extra_branches", concept: "Sucursales extra", quantity: 2, unit_price: "10.00", amount: "20.00" },
      ],
      balance: "-20.00",
      pending_charges: [],
    };
    expect(priceRows(billing, money)).toEqual({
      rows: [
        { label: "Plan Tienda", detail: null, amount: "$ 50.00" },
        { label: "Sucursales extra", detail: "2 × $ 10.00", amount: "$ 20.00" },
      ],
      total: "$ 70.00",
    });
    expect(accountSummary(billing, money)).toMatchObject({ balance: "Debes $ 20.00", owes: true });
  });

  it("dates the history in the store's time zone (La Paz by default)", () => {
    const entry = { id: "h1", kind: "trial_ended", actor: "system" as const, created_at: "2026-11-20T02:30:00Z", details: {} };
    expect(historyLine(entry).date).toBe("19/11");
    expect(historyLine(entry, "Europe/Madrid").date).toBe("20/11");
  });
});
