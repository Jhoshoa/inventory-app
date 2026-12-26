import { describe, expect, it } from "vitest";
import { matchesPosQuery } from "./search";

const product = { name: "Azúcar Rubia 1kg", qr_code: "QR-779A" };

describe("matchesPosQuery", () => {
  it("finds by name without accents or case", () => {
    expect(matchesPosQuery(product, "azucar")).toBe(true);
    expect(matchesPosQuery(product, "RUBIA")).toBe(true);
    expect(matchesPosQuery(product, "  azúcar  rubia ")).toBe(true);
    expect(matchesPosQuery(product, "arroz")).toBe(false);
  });

  it("finds by the exact barcode, any case, never by a piece of it", () => {
    expect(matchesPosQuery(product, "qr-779a")).toBe(true);
    expect(matchesPosQuery(product, "779")).toBe(false);
  });

  it("an empty search matches nothing", () => {
    expect(matchesPosQuery(product, "   ")).toBe(false);
    expect(matchesPosQuery({ name: "Pan", qr_code: null }, "")).toBe(false);
  });
});
