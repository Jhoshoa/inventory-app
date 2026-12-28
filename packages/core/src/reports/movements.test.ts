import { describe, expect, it } from "vitest";
import { dayRangeIso, exportFilename, zoneOffsetMinutes } from "./movements";

describe("rango en la zona de la tienda", () => {
  it("La Paz es −4 todo el año", () => {
    expect(zoneOffsetMinutes(new Date("2026-07-01T12:00:00Z"), "America/La_Paz")).toBe(-240);
    expect(dayRangeIso("2026-12-01", "2026-12-28", "America/La_Paz")).toEqual({ from: "2026-12-01T04:00:00.000Z", to: "2026-12-29T03:59:59.999Z" });
  });

  it("vale para otras zonas, con horario de verano", () => {
    expect(dayRangeIso("2026-12-28", "2026-12-28", "America/Lima")).toEqual({ from: "2026-12-28T05:00:00.000Z", to: "2026-12-29T04:59:59.999Z" });
    // Madrid en verano es +2 y en invierno +1.
    expect(dayRangeIso("2026-07-10", "2026-07-10", "Europe/Madrid").from).toBe("2026-07-09T22:00:00.000Z");
    expect(dayRangeIso("2026-01-10", "2026-01-10", "Europe/Madrid").from).toBe("2026-01-09T23:00:00.000Z");
  });

  it("nombra el archivo con el rango", () => {
    expect(exportFilename("products", "2026-12-01", "2026-12-28")).toBe("productos.csv");
    expect(exportFilename("sales", "2026-12-28", "2026-12-28")).toBe("ventas-2026-12-28.csv");
    expect(exportFilename("cash-movements", "2026-12-01", "2026-12-28")).toBe("movimientos-de-caja-2026-12-01-al-2026-12-28.csv");
  });
});
