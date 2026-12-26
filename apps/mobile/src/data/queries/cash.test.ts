import { cashActionRequest } from "./cash";

jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));

describe("cashActionRequest", () => {
  it("cerrar sin contar no manda efectivo contado (la API lo rechaza si van los dos)", () => {
    expect(cashActionRequest({ kind: "close", skip_cash_count: true, counted_cash_amount: "10", closing_note: null })).toEqual({
      path: "/store-day/close",
      body: { skip_cash_count: true, closing_note: null },
    });
  });

  it("reabrir y anular van a sus rutas", () => {
    expect(cashActionRequest({ kind: "reopen", opening_note: "Llegó un cliente" })).toEqual({ path: "/store-day/reopen", body: { opening_note: "Llegó un cliente" } });
    expect(cashActionRequest({ kind: "void", id: "a/b", void_reason: "x" }).path).toBe("/cash-movements/a%2Fb/void");
  });
});
