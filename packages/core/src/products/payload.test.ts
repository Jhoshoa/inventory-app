import { describe, expect, it } from "vitest";
import { productCreatePayload, productUpdatePayload, stockAdjustmentPayload } from "./payload";
import { productToFormValues } from "./schemas";

const values = (overrides: Partial<ReturnType<typeof productToFormValues>> = {}) => ({
  ...productToFormValues(),
  name: "  Salteña ",
  price: "14,50",
  stock: "12",
  ...overrides,
});

describe("productCreatePayload", () => {
  it("convierte montos con coma, recorta textos y deja la foto para después", () => {
    const body = productCreatePayload(values({ cost_price: "9,5", sku: " sal-1 ", qr_code: "" }), 2);
    expect(body).toMatchObject({
      name: "Salteña",
      price: "14.50",
      stock: 12,
      cost_price: "9.5",
      sku: "sal-1",
      qr_code: null,
      photo_url: null,
      min_stock: 1,
      unit: "unidad",
      discount_type: null,
      discount_value: "0",
      discount_ends_at: null,
    });
    expect(body).not.toHaveProperty("expires_on");
  });

  it("usa los decimales de la moneda (CLP sin centavos) y el porcentaje siempre con decimales", () => {
    const body = productCreatePayload(values({ price: "1.250", discount_type: "percentage", discount_value: "12,5" }), 0);
    expect(body.price).toBe("1250");
    expect(body.discount_value).toBe("12.5");
  });

  it("con vencimiento manda el primer lote; aviso vacío usa el de la tienda", () => {
    const body = productCreatePayload(values({ expires_on: "2027-03-01", alert_days: "" }), 2);
    expect(body).toMatchObject({ expires_on: "2027-03-01", alert_days: null });
  });

  it("descuento con fecha de fin: hasta el final de ese día", () => {
    const body = productCreatePayload(
      values({ discount_type: "fixed", discount_value: "2", discount_ends_at: "2027-01-10" }),
      2,
    );
    expect(body).toMatchObject({ discount_type: "fixed", discount_value: "2", discount_ends_at: "2027-01-10T23:59:59.999Z" });
  });
});

describe("productUpdatePayload", () => {
  it("no manda el stock y sin descuento lo quita", () => {
    const body = productUpdatePayload(values(), 2);
    expect(body).not.toHaveProperty("stock");
    expect(body).toMatchObject({ remove_discount: true, discount_value: null, discount_type: null });
  });
});

describe("stockAdjustmentPayload", () => {
  it("descontar con razón y lote; agregar con vencimiento", () => {
    expect(stockAdjustmentPayload({ quantity: "-2", reason: " Vencido ", batchId: "b1" })).toEqual({
      quantity: -2,
      reason: "Vencido",
      batch_id: "b1",
    });
    expect(stockAdjustmentPayload({ quantity: "5", reason: "", expiresOn: "2027-02-01", alertDays: "7" })).toEqual({
      quantity: 5,
      reason: null,
      expires_on: "2027-02-01",
      alert_days: 7,
    });
  });
});
