import { greeting, productsCount, sinceText, zoneCity } from "@/lib/format";
import { quantity, stockBadge } from "./stock";

describe("stock y textos", () => {
  it("agotado, poco y normal (con plural de la unidad)", () => {
    expect(stockBadge({ stock: 0, minStock: 2, unit: "unidad" })).toEqual({ label: "Agotado", tone: "danger" });
    expect(stockBadge({ stock: 2, minStock: 2, unit: "unidad" })).toEqual({ label: "Quedan 2 unidades", tone: "warning" });
    expect(stockBadge({ stock: 1, minStock: 0, unit: "caja" })).toEqual({ label: "1 caja", tone: "neutral" });
    expect(stockBadge({ stock: 8, minStock: 2, unit: "kg" })).toEqual({ label: "8 kg", tone: "neutral" });
    expect(quantity(0, "unidad")).toBe("0 unidades");
    expect(quantity(1, "unidad")).toBe("1 unidad");
  });

  it("saludo con la hora del negocio, no la del teléfono", () => {
    const at = new Date("2026-12-25T15:00:00Z"); // 11:00 en La Paz, 12:00 en Santiago (verano)
    expect(greeting(at, "America/La_Paz")).toBe("Buen día");
    expect(greeting(at, "America/Santiago")).toBe("Buenas tardes");
  });

  it("hace cuánto y nombre de la zona", () => {
    const now = new Date("2026-12-25T15:00:00Z");
    expect(sinceText(null, now)).toBe("nunca");
    expect(sinceText("2026-12-25T14:59:40Z", now)).toBe("recién");
    expect(sinceText("2026-12-25T14:50:00Z", now)).toBe("hace 10 min");
    expect(sinceText("2026-12-25T12:00:00Z", now)).toBe("hace 3 h");
    expect(zoneCity("America/La_Paz")).toBe("La Paz");
    expect(productsCount(1)).toBe("1 producto");
    expect(productsCount(0)).toBe("0 productos");
  });
});
