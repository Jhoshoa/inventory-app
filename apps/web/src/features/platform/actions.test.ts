import { afterEach, describe, expect, it, vi } from "vitest";
import { amountMismatch, errorMessage, normalizeAmount, recordPayment } from "./actions";

describe("Plataforma · acciones", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("normalizes amounts the way people type them", () => {
    expect(normalizeAmount("70")).toBe("70.00");
    expect(normalizeAmount("70,5")).toBe("70.50");
    expect(normalizeAmount(" 210.00 ")).toBe("210.00");
    expect(normalizeAmount("abc")).toBe("");
    expect(normalizeAmount("1.000,00")).toBe("");
  });

  it("warns when the amount is not price × months", () => {
    expect(amountMismatch("210.00", "70.00", 3)).toBe(false);
    expect(amountMismatch("200.00", "70.00", 3)).toBe(true);
    // Con el monto de la API (mes por mes, con promoción) se compara contra ese.
    expect(amountMismatch("190.00", "50.00", 3, "190.00")).toBe(false);
    expect(amountMismatch("150.00", "50.00", 3, "190.00")).toBe(true);
    expect(amountMismatch("200.00", null, 3)).toBe(false);
  });

  it("reads FastAPI errors", () => {
    expect(errorMessage({ detail: "Esa referencia ya se usó" })).toBe("Esa referencia ya se usó");
    expect(errorMessage({ detail: [{ msg: "Value error, muy corto" }] })).toBe("muy corto");
    expect(errorMessage({ detail: { message: "Tienda sin cobro" } })).toBe("Tienda sin cobro");
    expect(errorMessage(null)).toMatch(/No se pudo/);
  });

  it("sends the payment through the proxy with the date at noon in Bolivia", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await recordPayment("store 1", { reference: "QR-1", amount: "70.00", months: 1, method: "qr", paid_on: "2026-12-22" });

    expect(result.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/platform/stores/store%201/payments");
    expect(JSON.parse(init.body)).toEqual({
      reference: "QR-1",
      amount: "70.00",
      months: 1,
      method: "qr",
      paid_at: "2026-12-22T12:00:00-04:00",
    });
  });

  it("returns the API message on a conflict", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: "Ya existe" }), { status: 409 })));
    expect(await recordPayment("s", { reference: "QR-1", amount: "1.00", months: 1, method: "qr" })).toEqual({
      ok: false,
      status: 409,
      message: "Ya existe",
    });
  });
});
