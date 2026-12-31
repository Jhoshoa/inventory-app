import { ApiError } from "@/data/api/errors";
import { createApiSyncTransport } from "./apiSyncTransport";

const ok = { results: [], server_time: "t" };

describe("transporte del sync (cliente de la app)", () => {
  it("envía al negocio y a la sucursal de las ventas, no a la de la sesión", async () => {
    const request = jest.fn().mockResolvedValue(ok);
    const transport = createApiSyncTransport(request);
    expect(await transport.push({ deviceId: "d1", storeId: "s1", branchId: "b2", changes: [] })).toEqual({ kind: "ok", data: ok });
    await transport.push({ deviceId: "d1", storeId: "s1", branchId: null, changes: [] });
    expect(request.mock.calls[0]).toEqual([
      "/sync/push",
      expect.objectContaining({ body: { device_id: "d1", changes: [] }, headers: { "X-Store-Id": "s1", "X-Branch-Id": "b2" } }),
    ]);
    // Venta guardada sin sucursal: la API usa la Principal (no la de la sesión actual).
    expect(request.mock.calls[1][1].headers).toEqual({ "X-Store-Id": "s1", "X-Branch-Id": null });
  });

  it("sin red o red lenta: se reintenta después", async () => {
    const transport = createApiSyncTransport(jest.fn().mockRejectedValue(new ApiError("Sin conexión", 0, "network")));
    expect(await transport.push({ deviceId: "d1", changes: [] })).toEqual({ kind: "network" });
    const slow = createApiSyncTransport(jest.fn().mockRejectedValue(new ApiError("lenta", 0, "timeout")));
    expect(await slow.push({ deviceId: "d1", changes: [] })).toEqual({ kind: "network" });
  });

  it("error de la API: pasa el estado y el code del cuerpo (sucursal que ya no es suya)", async () => {
    const error = new ApiError("x", 409, "http", { code: "branch_context_mismatch", detail: "x" });
    const transport = createApiSyncTransport(jest.fn().mockRejectedValue(error));
    expect(await transport.push({ deviceId: "d1", branchId: "b1", changes: [] })).toEqual({ kind: "http", status: 409, code: "branch_context_mismatch" });
    const plain = createApiSyncTransport(jest.fn().mockRejectedValue(new ApiError("x", 500, "http", "texto")));
    expect(await plain.push({ deviceId: "d1", changes: [] })).toEqual({ kind: "http", status: 500, code: null });
  });

  it("la primera descarga tiene más tiempo; si falla, no se rompe nada", async () => {
    const request = jest.fn().mockResolvedValue({ changes: [], server_time: "t" });
    const transport = createApiSyncTransport(request);
    await transport.pull({ deviceId: "d1", since: "1970-01-01T00:00:00.000Z", storeId: "s1", branchId: "b1" });
    await transport.pull({ deviceId: "d1", since: "2026-12-25T00:00:00Z", storeId: "s1", branchId: "b1" });
    expect(request.mock.calls[0][1].timeoutMs).toBe(60000);
    expect(request.mock.calls[1][1].timeoutMs).toBe(20000);
    // Solo el catálogo: sin ventas ni movimientos (la primera descarga baja mucho menos).
    expect(request.mock.calls[0][1].body).toEqual({ device_id: "d1", since: "1970-01-01T00:00:00.000Z", entities: ["product"] });
    const failing = createApiSyncTransport(jest.fn().mockRejectedValue(new Error("x")));
    expect(await failing.pull({ deviceId: "d1", since: "t" })).toEqual({ ok: false });
  });
});
