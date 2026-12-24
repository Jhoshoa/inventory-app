import { describe, expect, it } from "vitest";
import { balanceText, newChargeKey } from "./account";

const fmt = (v: string) => `Bs ${Number(v).toFixed(2)}`;

describe("cuenta de cobro", () => {
  it("says what the balance means", () => {
    expect(balanceText("10.00", fmt)).toEqual({ text: "Bs 10.00 a favor", tone: "success" });
    expect(balanceText("-20.32", fmt)).toEqual({ text: "Debe Bs 20.32", tone: "danger" });
    expect(balanceText("0.00", fmt).text).toBe("Al día");
  });

  it("makes a new key each time", () => {
    const a = newChargeKey();
    expect(a).toMatch(/^chg-/);
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(newChargeKey()).not.toBe(a);
  });
});
