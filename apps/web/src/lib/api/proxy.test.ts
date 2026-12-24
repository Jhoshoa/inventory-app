import { afterEach, describe, expect, it, vi } from "vitest";
import { buildBackendUrl, proxyRequest } from "./proxy";

vi.mock("@/lib/auth/session", () => ({
  getAuthToken: async () => "token-1",
  getSessionStoreId: async () => "store-session",
  getSessionBranchId: async () => "branch-session",
}));

describe("buildBackendUrl", () => {
  it("forwards path and query to the backend API", () => {
    const url = buildBackendUrl(
      "http://localhost:3010/api/products?limit=10&search=rice",
      ["products"],
    );

    expect(url.toString()).toBe(
      "http://localhost:8001/api/v1/products?limit=10&search=rice",
    );
  });
});

describe("proxyRequest", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the file name of downloads and drops other backend headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("Fecha,Tienda\n", {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="pagos.csv"',
          "set-cookie": "x=1",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyRequest(
      new Request("http://localhost:3010/api/platform/payments?format=csv", {
        headers: { "user-agent": "Mozilla/5.0 (iPhone)", cookie: "sb=secret", "x-forwarded-for": "190.129.1.2" },
      }),
      { path: ["platform", "payments"] },
    );

    expect(response.headers.get("content-disposition")).toBe('attachment; filename="pagos.csv"');
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("set-cookie")).toBeNull();
    const sent = fetchMock.mock.calls[0][1].headers as Headers;
    expect(sent.get("authorization")).toBe("Bearer token-1");
    // El equipo y la IP del navegador llegan al backend (registro de Plataforma); las cookies no.
    expect(sent.get("user-agent")).toBe("Mozilla/5.0 (iPhone)");
    expect(sent.get("x-forwarded-for")).toBe("190.129.1.2");
    expect(sent.get("cookie")).toBeNull();
  });
  it("forwards the proposed store so the API can check it", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await proxyRequest(
      new Request("http://localhost:3010/api/sync/push", { method: "POST", body: "{}", headers: { "x-store-id": "store-a" } }),
      { path: ["sync", "push"] },
    );
    await proxyRequest(new Request("http://localhost:3010/api/products"), { path: ["products"] });

    expect((fetchMock.mock.calls[0][1].headers as Headers).get("x-store-id")).toBe("store-a");
    // Sin la cabecera, la tienda de la sesión de este equipo (Fase 2).
    expect((fetchMock.mock.calls[1][1].headers as Headers).get("x-store-id")).toBe("store-session");
  });

  it("adds the session branch only for the session store (phase 3b)", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await proxyRequest(new Request("http://localhost:3010/api/products"), { path: ["products"] });
    await proxyRequest(
      new Request("http://localhost:3010/api/sync/push", { method: "POST", body: "{}", headers: { "x-branch-id": "branch-a" } }),
      { path: ["sync", "push"] },
    );
    await proxyRequest(
      new Request("http://localhost:3010/api/sync/push", { method: "POST", body: "{}", headers: { "x-store-id": "store-a" } }),
      { path: ["sync", "push"] },
    );

    const branch = (call: number) => (fetchMock.mock.calls[call][1].headers as Headers).get("x-branch-id");
    expect([branch(0), branch(1), branch(2)]).toEqual(["branch-session", "branch-a", null]);
  });
});
