import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSyncTransport } from "./syncTransport";

describe("fetchSyncTransport", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("la descarga pide solo el catálogo, con el negocio y la sucursal", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ changes: [], server_time: "t" })));
    vi.stubGlobal("fetch", fetchMock);

    expect(await fetchSyncTransport.pull({ deviceId: "d1", since: "2026-12-25T00:00:00Z", storeId: "s1", branchId: "b1" })).toEqual({
      ok: true,
      data: { changes: [], server_time: "t" },
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/sync/pull");
    expect(JSON.parse(String(init.body))).toEqual({ device_id: "d1", since: "2026-12-25T00:00:00Z", entities: ["product"] });
    expect(init.headers).toMatchObject({ "x-store-id": "s1", "x-branch-id": "b1" });
  });
});
