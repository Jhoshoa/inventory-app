import { describe, expect, it } from "vitest";
import { attentionItems, saleProducts, summaryQuery } from "./home";

describe("Inicio (web y app)", () => {
  it("pide el resumen del periodo: 7 días va por fechas", () => {
    expect(summaryQuery("today", "2026-12-29")).toEqual({ scope: "today" });
    expect(summaryQuery("month", "2026-12-29")).toEqual({ scope: "month" });
    expect(summaryQuery("7d", "2026-12-29")).toEqual({ from_date: "2026-12-23", to_date: "2026-12-29" });
  });

  it("Necesita atención: lotes, stock bajo y pedidos, con su detalle", () => {
    const now = new Date("2026-12-29T15:00:00Z");
    const items = attentionItems(
      {
        low_stock_count: 4,
        low_stock_products: [{ name: "Pan" }, { name: "Leche" }, { name: "Arroz" }],
        expiring_batches_count: 2,
        expired_batches_count: 1,
        expiry_alerts: [{ product_name: "Yogur", quantity_remaining: 6 }],
      },
      { count: 1, oldestAt: "2026-12-29T14:35:00Z" },
      now,
    );
    expect(items.map((item) => [item.key, item.title, item.detail, item.action])).toEqual([
      ["lotes", "2 lotes por vencer · 1 vencido", "Yogur · 6 u.", "Revisar"],
      ["stock", "4 productos con stock bajo", "Pan, Leche y 2 más", "Reponer"],
      ["pedidos", "1 pedido del catálogo", "El más antiguo hace 25 min", "Responder"],
    ]);
    expect(attentionItems({ low_stock_count: 0 }, { count: 0, oldestAt: null })).toEqual([]);
  });

  it("Necesita atención: los descuentos que terminan pronto, al final", () => {
    const one = attentionItems({ low_stock_count: 0, discounts_ending_count: 1, discounts_ending: [{ name: "Yogur" }] }, null);
    expect(one.map((item) => [item.key, item.title, item.detail, item.action])).toEqual([["descuentos", "1 descuento termina pronto", "Yogur", "Ver"]]);
    const many = attentionItems(
      { low_stock_count: 1, low_stock_products: [{ name: "Pan" }], discounts_ending_count: 4, discounts_ending: [{ name: "Yogur" }, { name: "Leche" }, { name: "Queso" }] },
      null,
    );
    expect(many.map((item) => [item.key, item.title, item.detail])).toEqual([
      ["stock", "1 producto con stock bajo", "Pan"],
      ["descuentos", "4 descuentos terminan pronto", "Yogur, Leche y 2 más"],
    ]);
  });

  it("lo vendido en una fila", () => {
    expect(saleProducts({ items: [{ product_name: "Coca Cola", quantity: 2 }, { product_name: "Pan", quantity: 1 }] })).toBe("Coca Cola × 2, Pan");
    expect(saleProducts({})).toBe("Venta");
  });
});
