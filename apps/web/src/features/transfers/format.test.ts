import { describe, expect, it } from "vitest";
import { receivedLines, stepWhen, transferSize, transferTag } from "./format";

describe("transfer format", () => {
  it("tags a transfer from where you look at it", () => {
    const sent = { status: "sent" as const, missing: 0, to_branch_id: "centro" };
    expect(transferTag(sent, "centro").label).toBe("Por recibir");
    expect(transferTag(sent, "principal").label).toBe("En camino");
    expect(transferTag({ ...sent, status: "received", missing: 1 }, "centro").label).toBe("Con diferencia");
    expect(transferTag({ ...sent, status: "received" }, "centro").label).toBe("Recibida");
    expect(transferTag({ ...sent, status: "draft" }, "centro").label).toBe("Borrador");
  });

  it("says size and when", () => {
    expect(transferSize({ products: 1, units: 12 })).toBe("1 producto · 12 u.");
    expect(transferSize({ products: 3, units: 25 })).toBe("3 productos · 25 u.");
    // Hora de Bolivia (UTC−4) sin importar dónde corra: 13:52 UTC son las 09:52.
    const now = new Date("2026-12-24T19:00:00Z");
    expect(stepWhen("2026-12-24T13:52:00Z", now)).toBe("Hoy 09:52");
    expect(stepWhen("2026-12-23T22:20:00Z", now)).toBe("Ayer 18:20");
    // 02:00 UTC del 24 todavía es el 23 en Bolivia.
    expect(stepWhen("2026-12-24T02:00:00Z", now)).toBe("Ayer 22:00");
    expect(stepWhen("2026-11-09T18:03:00Z", now)).toBe("09/11 14:03");
  });

  it("sends nothing when everything arrived, and asks why when less did", () => {
    const items = [
      { product_id: "arroz", quantity: 10 },
      { product_id: "leche", quantity: 12 },
    ];
    expect(receivedLines(items, {}, {})).toEqual([]);
    expect(receivedLines(items, { leche: 11 }, {})).toBeNull();
    expect(receivedLines(items, { leche: 11 }, { leche: "damaged" })).toEqual([
      { productId: "arroz", quantityReceived: 10, reason: null },
      { productId: "leche", quantityReceived: 11, reason: "damaged" },
    ]);
    // Nunca más de lo enviado.
    expect(receivedLines(items, { arroz: 15 }, {})).toEqual([]);
  });
});
