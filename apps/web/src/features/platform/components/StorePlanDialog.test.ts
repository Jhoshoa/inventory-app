import { describe, expect, it } from "vitest";
import { storePlanChanges } from "./StorePlanDialog";

const store = { id: "s1", name: "Bazar", plan_code: "standard", custom_price: null, billing_exempt: false };
const form = { planCode: "standard", special: false, price: "", exempt: false };

describe("storePlanChanges", () => {
  it("sends nothing when nothing changed", () => {
    expect(storePlanChanges(store, form)).toBeNull();
    expect(storePlanChanges({ ...store, custom_price: "50.00" }, { ...form, special: true, price: "50" })).toBeNull();
  });

  it("sends only what changed", () => {
    expect(storePlanChanges(store, { ...form, special: true, price: "55,5" })).toEqual({ custom_price: "55.50" });
    expect(storePlanChanges(store, { ...form, planCode: "multi_branch" })).toEqual({ plan_code: "multi_branch" });
    expect(storePlanChanges(store, { ...form, exempt: true })).toEqual({ billing_exempt: true });
  });

  it("clears the special price with null", () => {
    expect(storePlanChanges({ ...store, custom_price: "50.00" }, form)).toEqual({ custom_price: null });
  });
});
