import { describe, expect, it } from "vitest";
import { saveOrderForPos, takeOrderForPos, type PosOrder } from "./order";

// Armar la venta (resolveOrderItems) se prueba en @inventory/core; acá, dónde se guarda el pedido.
const order: PosOrder = {
  id: "o-1",
  customerName: "Ana",
  items: [{ productId: "a", name: "A", quantity: 2 }],
};

describe("Cobrar en Vender", () => {
  it("takes the order once and only for the same id", () => {
    saveOrderForPos(order);
    expect(takeOrderForPos("otro")).toBeNull();
    saveOrderForPos(order);
    expect(takeOrderForPos("o-1")).toEqual(order);
    expect(takeOrderForPos("o-1")).toBeNull();
  });
});
