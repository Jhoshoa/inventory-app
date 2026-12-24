import { describe, expect, it } from "vitest";
import { formatCurrency } from "@/lib/format/currency";
import { ago, changeSummary, featureNames, historyReason, paymentMessage, shortDate, stateBadge, whatsappUrl } from "./format";

const now = new Date("2026-12-22T15:00:00Z");
const base = { next_billing_date: null, grace_ends_at: null, trial_expires_at: null };

describe("Plataforma · textos", () => {
  it("always shows the state with its date", () => {
    expect(stateBadge({ ...base, state: "active", next_billing_date: "2027-01-22T12:00:00Z" })).toEqual({
      label: "Al día hasta 22/01",
      tone: "success",
    });
    expect(stateBadge({ ...base, state: "due_soon", next_billing_date: "2026-12-24T12:00:00Z" }).label).toBe("Vence 24/12");
    expect(stateBadge({ ...base, state: "grace", grace_ends_at: "2026-12-30T12:00:00Z" })).toEqual({
      label: "Gracia hasta 30/12",
      tone: "warning",
    });
    expect(stateBadge({ ...base, state: "read_only", read_only_since: "2026-12-16T12:00:00Z" })).toEqual({
      label: "Consulta desde 16/12",
      tone: "danger",
    });
    expect(stateBadge({ ...base, state: "read_only", trial_expires_at: "2026-11-12T12:00:00Z" }).label).toBe("Consulta desde 12/11");
    expect(stateBadge({ ...base, state: "trial", trial_expires_at: "2027-01-09T15:00:00Z" }, now).label).toBe("Prueba · 18 días");
    expect(stateBadge({ ...base, state: "exempt" }).label).toBe("Sin cobro");
    expect(stateBadge({ ...base, state: "blocked" }).tone).toBe("danger");
  });

  it("uses Bolivia time for dates", () => {
    // 02:00 UTC del 23 es todavía 22 en La Paz.
    expect(shortDate("2026-12-23T02:00:00Z")).toBe("22/12");
  });

  it("says how long ago", () => {
    expect(ago("2026-12-22T14:55:00Z", now)).toBe("hace 5 min");
    expect(ago("2026-12-22T10:00:00Z", now)).toBe("hace 5 horas");
    expect(ago("2026-12-20T15:00:00Z", now)).toBe("hace 2 días");
  });

  it("summarizes changes in the log", () => {
    expect(
      changeSummary(
        { next_billing_date: "2026-12-22T12:00:00Z" },
        { next_billing_date: "2027-01-22T12:00:00Z", reference: "QR-88213" },
      ),
    ).toBe("vence 22/12 → 22/01 · QR-88213");
    expect(changeSummary({ billing_exempt: false }, { billing_exempt: true })).toBe("sin cobro no → sí");
    expect(
      changeSummary({ subscription_status: "active", access_status: "active" }, { subscription_status: "past_due", access_status: "active" }),
    ).toBe("estado activo → vencido");
  });

  it("labels fixed reasons and keeps staff notes as notes", () => {
    expect(historyReason("payment_confirmed")).toEqual({ label: "Pago registrado", isNote: false });
    expect(historyReason("Acuerdo con el cliente")).toEqual({ label: "Acuerdo con el cliente", isNote: true });
  });

  it("builds a WhatsApp link with the message", () => {
    expect(whatsappUrl("700 12345", "hola")).toBe("https://wa.me/59170012345?text=hola");
    expect(whatsappUrl("+591 70012345", "hola")).toBe("https://wa.me/59170012345?text=hola");
    expect(whatsappUrl(null, "hola")).toBeNull();
    expect(paymentMessage({ name: "Ferretería López", owner_name: "Juan López" }, "70.00")).toBe(
      `Hola Juan, para renovar Ferretería López son ${formatCurrency(70)} (1 mes). Te paso los datos para pagar.`,
    );
  });
});

describe("Plataforma · plazo", () => {
  it("adds the days to the current deadline, or to today when it already passed", async () => {
    const { newGraceEnd } = await import("./components/ReasonActions");
    const now = new Date("2026-12-22T15:00:00Z");
    expect(newGraceEnd("2026-12-27T15:00:00Z", 3, now)).toBe("2026-12-30T15:00:00.000Z");
    expect(newGraceEnd("2026-12-20T15:00:00Z", 3, now)).toBe("2026-12-25T15:00:00.000Z");
    expect(newGraceEnd(null, 7, now)).toBe("2026-12-29T15:00:00.000Z");
  });
});

describe("Plataforma · precios", () => {
  it("labels the price with the plan or the special price", async () => {
    const { priceLabel, currentMonth } = await import("./format");
    const { formatCurrency } = await import("@/lib/format/currency");
    expect(priceLabel({ billing_exempt: false, monthly_amount: "70.00", plan_name: "Estándar", custom_price: null })).toBe(
      `Estándar · ${formatCurrency(70)}/mes`,
    );
    expect(priceLabel({ billing_exempt: false, monthly_amount: "50.00", plan_name: "Estándar", custom_price: "50.00" })).toBe(
      `Precio especial · ${formatCurrency(50)}/mes`,
    );
    expect(priceLabel({ billing_exempt: true, monthly_amount: null })).toBe("Sin cobro");
    expect(
      priceLabel({ billing_exempt: false, monthly_amount: "50.00", plan_name: "Estándar", custom_price: null, promotion: { name: "Verano" } }),
    ).toBe(`Promoción Verano · ${formatCurrency(50)}/mes`);
    const { planLabel } = await import("./format");
    expect(planLabel("multi_branch")).toBe("Multi-sucursal");
    expect(planLabel("gold")).toBe("gold");
    expect(currentMonth(new Date("2026-12-01T02:00:00Z"))).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });
});

describe("Plataforma · funciones en el registro", () => {
  const names = featureNames([
    { key: "multi_branch", name: "Multi-sucursal" },
    { key: "consolidated_reports", name: "Reportes consolidados" },
  ]);

  it("summarizes feature changes with the catalog names", () => {
    expect(changeSummary({ code: "standard", features: [] }, { code: "standard", features: ["consolidated_reports"] }, names)).toBe(
      "funciones ninguna → Reportes consolidados",
    );
    expect(
      changeSummary(
        { feature: "multi_branch", enabled: false, origin: null, limit: null },
        { feature: "multi_branch", enabled: true, origin: "manual", limit: 3 },
        names,
      ),
    ).toBe("Multi-sucursal: prendida no → sí · origen — → a mano · límite — → 3");
  });

  it("falls back to the key when the catalog did not load", () => {
    expect(changeSummary({ feature: "facturacion", enabled: false }, { feature: "facturacion", enabled: true })).toBe(
      "facturacion: prendida no → sí",
    );
  });
});

describe("Plataforma · equipo en el registro", () => {
  it("names the browser and system", async () => {
    const { deviceLabel } = await import("./format");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")).toBe(
      "Chrome en Windows",
    );
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1")).toBe(
      "Safari en iPhone",
    );
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 EdgA/131 Edg/131")).toBe(
      "Edge en Android",
    );
    expect(deviceLabel("node")).toBe("node");
    expect(deviceLabel(null)).toBeNull();
  });
});

describe("solicitudes atrasadas", () => {
  it("marks requests open for 7 days or more", async () => {
    const { isStaleRequest, waitingDays } = await import("./format");
    const now = new Date("2026-12-22T12:00:00Z");
    expect(isStaleRequest("2026-12-15T12:00:00Z", now)).toBe(true);
    expect(isStaleRequest("2026-12-15T12:00:01Z", now)).toBe(false);
    expect(waitingDays("2026-12-12T11:00:00Z", now)).toBe(10);
  });
});

describe("storeRoleLabel", () => {
  it("names store roles in Spanish", async () => {
    const { storeRoleLabel } = await import("./format");
    expect(storeRoleLabel("owner")).toBe("Dueño");
    expect(storeRoleLabel("cashier")).toBe("Cajero");
    expect(storeRoleLabel("other")).toBe("other");
  });
});

describe("Plataforma · cambios del equipo", () => {
  it("names the person and the role", async () => {
    const { changeSummary, actionLabel } = await import("./format");
    expect(
      changeSummary({ email: "ana@x.bo", platform_role: "support" }, { email: "ana@x.bo", platform_role: "billing" }),
    ).toBe("ana@x.bo: rol Soporte → Cobros");
    expect(changeSummary({ email: "ana@x.bo", platform_role: "billing" }, { email: "ana@x.bo", platform_role: null })).toBe(
      "ana@x.bo: rol Cobros → —",
    );
    expect(actionLabel("team.member_added")).toBe("Persona sumada al equipo");
  });
});

describe("corregir vencimiento · fechas", () => {
  it("works with Bolivia calendar days", async () => {
    const { todayBo, addDaysIso, daysBetween } = await import("./format");
    expect(todayBo(new Date("2026-12-23T02:00:00Z"))).toBe("2026-12-22"); // 22:00 en Bolivia
    expect(addDaysIso("2026-12-22", 24)).toBe("2027-01-15");
    expect(daysBetween("2026-12-22", "2027-01-15")).toBe(24);
  });
});
