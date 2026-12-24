import { describe, expect, it } from "vitest";
import type { BillingStatus } from "./api/billing";
import { accountSummary, historyLine, planCard, planFacts, priceRows } from "./billing";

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

describe("Plan y pagos", () => {
  it("shows the trial with its days and end date", () => {
    expect(planCard(base)).toMatchObject({
      title: "Prueba gratis",
      headline: "Quedan 9 días",
      detail: "Tu prueba termina el 19/11/2026. Para seguir usando la tienda, pide tu plan antes de esa fecha.",
      tone: "info",
    });
    expect(planCard({ ...base, days_until_trial_ends: 2 }).tone).toBe("warning");
    expect(planFacts(base)).toEqual([
      ["Suscripción", "Prueba"],
      ["Acceso", "Activo"],
      ["Fin de la prueba", "19/11/2026"],
      ["Próxima facturación", "—"],
    ]);
  });

  it("shows active, grace and suspended", () => {
    expect(planCard({ ...base, subscription_status: "active", next_billing_date: "2026-12-10" })).toMatchObject({
      title: "Activo",
      headline: "Próximo pago 10/12",
      tone: "success",
    });
    expect(planCard({ ...base, subscription_status: "past_due", grace_days_remaining: 3 })).toMatchObject({
      title: "En gracia",
      headline: "Quedan 3 días para pagar",
      tone: "warning",
    });
    expect(planCard({ ...base, subscription_status: "expired", access_status: "suspended" })).toMatchObject({
      title: "Suspendido",
      headline: "Solo puedes ver y pagar",
      tone: "danger",
    });
  });

  it("shows an exempt store without dates or a pay button", () => {
    const exempt = { ...base, subscription_status: "active", next_billing_date: "2099-12-31", billing_exempt: true };
    expect(planCard(exempt)).toMatchObject({ title: "Activo", headline: "Sin cobro", tone: "success", canPay: false });
    expect(planFacts(exempt)).toEqual([
      ["Suscripción", "Activo"],
      ["Acceso", "Activo"],
      ["Cobro", "Sin cobro"],
    ]);
  });

  it("writes each history line with fixed texts", () => {
    const line = (kind: string, actor: "store" | "team" | "system", details = {}) =>
      historyLine({ id: "1", kind, actor, details, created_at: "2026-11-05T12:00:00Z" });
    expect(line("trial_ended", "system")).toEqual({ date: "05/11", reason: "Terminó la prueba", who: "Sistema" });
    expect(line("payment_requested", "store")).toEqual({ date: "05/11", reason: "Pediste pagar", who: "Tú" });
    expect(line("payment_recorded", "team", { months: 1 }).reason).toBe("Pago registrado · 1 mes");
    expect(line("payment_recorded", "team", { months: 3 })).toEqual({
      date: "05/11",
      reason: "Pago registrado · 3 meses",
      who: "Equipo de Tu Tiendamiga",
    });
    expect(line("grace_extended", "team", { grace_ends_at: "2026-12-30T15:00:00Z" }).reason).toBe(
      "Plazo extendido hasta el 30/12",
    );
    expect(line("grace_ended", "system").reason).toBe("Pasó a modo consulta");
    expect(line("features_updated", "team").reason).toBe("Funciones actualizadas");
    // 23:59 de Bolivia es 03:59 UTC del día siguiente: se muestra el día de Bolivia.
    expect(line("due_date_changed", "team", { next_billing_date: "2027-01-22T03:59:59Z" }).reason).toBe(
      "Vencimiento ajustado · al día hasta el 21/01",
    );
    expect(line("due_date_changed", "team", { trial_expires_at: "2027-01-22T03:59:59Z" }).reason).toBe("Prueba hasta el 21/01");
  });

  it("never shows anything but the fixed text for unknown kinds", () => {
    const line = historyLine({ id: "1", kind: "algo_nuevo", actor: "team", details: {}, created_at: "2026-11-05T12:00:00Z" });
    expect(line).toEqual({ date: "05/11", reason: "Plan actualizado", who: "Equipo de Tu Tiendamiga" });
  });

  it("shows what is paid each month, line by line", () => {
    const price = priceRows({
      ...base,
      monthly_amount: "150.00",
      price_lines: [
        { kind: "plan", concept: "Plan Multi-sucursal", quantity: 1, unit_price: "100.00", amount: "100.00" },
        { kind: "extra_branches", concept: "Sucursales extra", quantity: 2, unit_price: "25.00", amount: "50.00" },
      ],
    });
    expect(price?.rows.map((r) => [r.label, r.detail])).toEqual([
      ["Plan Multi-sucursal", null],
      ["Sucursales extra", expect.stringMatching(/^2 × Bs\s?25,00$/)],
    ]);
    expect(price?.total).toMatch(/150,00/);
    expect(priceRows({ ...base, billing_exempt: true, monthly_amount: "70.00", price_lines: [] })).toBeNull();
  });

  it("shows what is owed with its explanation, or nothing when settled", () => {
    const owed = accountSummary({
      ...base,
      balance: "-16.94",
      pending_charges: [
        {
          id: "c1",
          concept: "Sucursal Centro",
          amount: "16.94",
          remaining: "16.94",
          created_at: "2026-12-25T12:00:00Z",
          lines: [{ kind: "proration", concept: "Sucursal Centro · Bs 25.00 × 21 ÷ 31 días", quantity: 1, unit_price: "16.94", amount: "16.94" }],
        },
      ],
    });
    expect(owed?.owes).toBe(true);
    expect(owed?.balance).toMatch(/^Debes Bs\s?16,94$/);
    expect(owed?.pending[0].detail[0]).toContain("21 ÷ 31");
    expect(accountSummary({ ...base, balance: "0.00", pending_charges: [] })).toBeNull();
    expect(accountSummary({ ...base, balance: "10.00" })?.balance).toMatch(/a favor$/);
  });
});
