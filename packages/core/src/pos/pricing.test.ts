import { describe, expect, it } from "vitest";
import { computeEffectivePrice, isDiscountExpired } from "./pricing";

const now = new Date("2026-11-11T12:00:00Z");

describe("precio con descuento", () => {
  it("aplica porcentaje y monto fijo, sin bajar de 0", () => {
    expect(computeEffectivePrice("10.00", "percentage", "10", "2026-11-12T00:00:00Z", now)).toBe("9.00");
    expect(computeEffectivePrice("10.00", "fixed", "2.5", null, now)).toBe("7.50");
    expect(computeEffectivePrice("10.00", "fixed", "15", null, now)).toBe("0.00");
  });

  it("un descuento vencido no vale (también en el instante exacto)", () => {
    expect(computeEffectivePrice("10.00", "percentage", "10", "2026-11-11T12:00:00Z", now)).toBe("10.00");
    expect(computeEffectivePrice("10.00", "percentage", "10", "2026-11-01T00:00:00Z", now)).toBe("10.00");
    expect(isDiscountExpired(null, now)).toBe(false);
    expect(isDiscountExpired("fecha rara", now)).toBe(false);
  });

  it("sin descuento o con datos raros devuelve el precio tal cual", () => {
    expect(computeEffectivePrice("10.00", null, "0", null, now)).toBe("10.00");
    expect(computeEffectivePrice("abc", "fixed", "1", null, now)).toBe("abc");
  });
});
