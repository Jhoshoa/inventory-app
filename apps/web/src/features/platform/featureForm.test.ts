import { describe, expect, it } from "vitest";
import { canCharge, expiryIso, featureRequest, featureStatus, initialFeatureForm, originLabel, wouldHave } from "./featureForm";
import type { StoreFeature } from "./types";

const base: StoreFeature = {
  key: "multi_branch",
  name: "Multi-sucursal",
  description: "",
  limit_label: "sucursales",
  in_plan: false,
  entitled: false,
  active: false,
  origin: null,
  global_on: false,
  limit: null,
  expires_at: null,
  note: null,
  granted_by_email: null,
  granted_at: null,
  expired_at: null,
  expired_enabled: null,
  expired_note: null,
  charged: false,
  addon_price: null,
};
const NOW = new Date("2026-12-23T16:00:00Z");

describe("featureForm", () => {
  it("starts from what the store has", () => {
    expect(initialFeatureForm(base).mode).toBe("plan");
    const gift = { ...base, origin: "manual" as const, entitled: true, limit: 3, expires_at: "2027-01-22T03:59:59Z" };
    expect(initialFeatureForm(gift)).toMatchObject({ mode: "on", limit: "3", expiry: "custom", date: "2027-01-21" });
    expect(initialFeatureForm({ ...base, origin: "manual" }).mode).toBe("off");
  });

  it("builds the end date", () => {
    expect(expiryIso("none", "", NOW)).toBeNull();
    expect(expiryIso("30", "", NOW)).toBe("2027-01-22T16:00:00.000Z");
    expect(expiryIso("custom", "2027-01-21", NOW)).toBe("2027-01-21T23:59:59-04:00");
    expect(expiryIso("custom", "", NOW)).toBeUndefined();
  });

  it("asks for a reason and valid values", () => {
    const form = { mode: "on" as const, limit: "3", expiry: "90" as const, date: "", reason: "Prueba 90 días", charged: false, billing: "next" as const };
    expect(featureRequest(base, form, NOW)).toEqual({
      mode: "on",
      limit_value: 3,
      expires_at: "2027-03-23T16:00:00.000Z",
      reason: "Prueba 90 días",
    });
    expect(featureRequest(base, { ...form, reason: "no" }, NOW)).toBeNull();
    expect(featureRequest(base, { ...form, limit: "0" }, NOW)).toBeNull();
    expect(featureRequest(base, { ...form, expiry: "custom", date: "2026-12-01" }, NOW)).toBeNull();
    expect(featureRequest(base, { ...form, mode: "plan" }, NOW)).toEqual({ mode: "plan", reason: "Prueba 90 días" });
    // Sin límite en funciones que no lo tienen, ni al apagar.
    expect(featureRequest({ ...base, limit_label: null }, form, NOW)?.limit_value).toBeNull();
    expect(featureRequest(base, { ...form, mode: "off" }, NOW)?.limit_value).toBeNull();
  });

  it("labels the state", () => {
    expect(featureStatus({ entitled: true, active: true }).label).toBe("Activa");
    expect(featureStatus({ entitled: true, active: false }).label).toBe("Prendida · global apagado");
    expect(featureStatus({ entitled: false, active: false }).label).toBe("Apagada");
    expect(originLabel("manual")).toBe("A mano");
    expect(wouldHave({ ...base, in_plan: true }, "plan")).toBe(true);
    expect(wouldHave(base, "off")).toBe(false);
  });
});

describe("featureForm · vencidas", () => {
  it("tells when a manual row expired", async () => {
    const { expiredText } = await import("./featureForm");
    const date = (iso: string) => iso.slice(0, 10);
    expect(expiredText({ ...base, expired_at: "2027-01-21T03:59:59Z", expired_enabled: true }, date)).toBe(
      "Prendida a mano hasta 2027-01-21 (vencida)",
    );
    expect(expiredText({ ...base, origin: "manual", expired_at: "2027-01-21T03:59:59Z" }, date)).toBeNull();
    expect(expiredText(base, date)).toBeNull();
  });

  it("charges an add-on only when it has a price and the plan does not include it", () => {
    const priced = { ...base, addon_price: "20.00" };
    expect(canCharge(priced)).toBe(true);
    expect(canCharge(base)).toBe(false);
    expect(canCharge({ ...priced, in_plan: true })).toBe(false);

    const form = { ...initialFeatureForm(priced), mode: "on" as const, reason: "Lo pidió", charged: true };
    expect(featureRequest(priced, form, NOW)).toMatchObject({ charged: true });
    expect(featureRequest(priced, form, NOW)?.prorate_now).toBeUndefined();
    expect(featureRequest(priced, { ...form, billing: "prorated" }, NOW)).toMatchObject({ charged: true, prorate_now: true });
    // Ya se cobraba: no se prorratea otra vez.
    const already = { ...priced, origin: "manual" as const, entitled: true, charged: true };
    expect(initialFeatureForm(already).charged).toBe(true);
    expect(featureRequest(already, { ...form, billing: "prorated" }, NOW)?.prorate_now).toBeUndefined();
    // Sin precio o apagada: no se manda.
    expect(featureRequest(base, form, NOW)?.charged).toBeUndefined();
    expect(featureRequest(priced, { ...form, mode: "off" }, NOW)?.charged).toBeUndefined();
  });
});
