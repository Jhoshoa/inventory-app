import { describe, expect, it } from "vitest";
import { startText, storeRequestTitle, suggestedTrial, validDays } from "./storeRequests";

describe("bandeja de solicitudes", () => {
  it("suggests no trial when the account already had one", () => {
    expect(suggestedTrial([{ had_trial: true }])).toBe(0);
    expect(suggestedTrial([{ had_trial: false }])).toBe(15);
  });

  it("explains how billing starts", () => {
    expect(startText(15, 7)).toMatch(/15 días/);
    expect(startText(0, 5)).toMatch(/5 días para pagarlo/);
  });

  it("checks the days", () => {
    expect(validDays("90", 0, 90)).toBe(90);
    expect(validDays("91", 0, 90)).toBeNull();
    expect(validDays("2.5", 0, 90)).toBeNull();
  });

  it("names requests", () => {
    expect(
      storeRequestTitle({ kind: "feature", store_name: null, feature_key: "transfers", feature_name: "Transferencias", branches_wanted: null }),
    ).toBe("Función: Transferencias");
    expect(storeRequestTitle({ kind: "feature", store_name: null, feature_key: "facturacion", branches_wanted: null })).toBe(
      "Función: facturacion",
    );
  });
});
