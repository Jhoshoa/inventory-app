import { describe, expect, it } from "vitest";
import { toPosProduct, toPosProductAt, type PosCatalogRecord } from "./catalog";

const record = (overrides: Partial<PosCatalogRecord> = {}): PosCatalogRecord => ({
  id: "p1",
  name: "Café",
  price: "20.00",
  stock: 4,
  unit: "unidad",
  qr_code: "779",
  discount_type: "percentage",
  discount_value: "10",
  discount_ends_at: "2026-12-31T23:59:59Z",
  effective_price: "18.00",
  ...overrides,
});

describe("toPosProduct", () => {
  it("keeps a live discount and the locations", () => {
    const product = toPosProductAt(record({ locations: [{ label: "Estante A", kind: "display" }] }), new Date("2026-12-25T12:00:00Z"));
    expect(product).toMatchObject({ effective_price: "18.00", discount_type: "percentage", discount_value: "10" });
    expect(product.locations).toEqual([{ label: "Estante A", kind: "display" }]);
  });

  it("drops a discount that expired after the last sync (offline)", () => {
    const product = toPosProductAt(record(), new Date("2027-01-02T00:00:00Z"));
    expect(product).toMatchObject({ effective_price: "20.00", discount_type: null, discount_value: "0" });
  });

  it("can be passed straight to .map (the index is not taken as the date)", () => {
    const products = [record({ id: "a" }), record({ id: "b" })].map(toPosProduct);
    expect(products.map((product) => product.id)).toEqual(["a", "b"]);
  });

  it("works with records saved before locations existed", () => {
    expect(toPosProduct(record({ discount_type: null, discount_ends_at: null })).locations).toEqual([]);
  });
});
