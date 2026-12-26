import { storeFormat } from "@inventory/core/format";
import { businessDateText, differenceText, savedDifferenceText } from "./cashView";

const bo = storeFormat(); // Bolivia

describe("cashView", () => {
  it("la fecha de la jornada no cae en el día anterior en La Paz", () => {
    expect(businessDateText(bo, "2026-12-25")).toContain("25");
  });

  it("dice si cuadra, falta o sobra", () => {
    expect(differenceText(bo, "150,30", "150.30", 2)).toEqual({ text: "Cuadra", tone: "success" });
    expect(differenceText(bo, "140", "150.30", 2)?.text).toMatch(/^Falta Bs\s10,30$/);
    expect(differenceText(bo, "151", "150.30", 2)?.text).toMatch(/^Sobra Bs\s0,70$/);
    expect(differenceText(bo, "", "150.30", 2)).toBeNull();
  });

  it("la diferencia guardada de un cierre", () => {
    expect(savedDifferenceText(bo, null)).toBe("Sin contar");
    expect(savedDifferenceText(bo, "0.00")).toBe("Cuadró");
    expect(savedDifferenceText(bo, "-10.30")).toMatch(/^Faltó Bs\s10,30$/);
  });
});
