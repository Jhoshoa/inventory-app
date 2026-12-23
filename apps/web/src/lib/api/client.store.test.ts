import { afterEach, describe, expect, it, vi } from "vitest";
import { serializeSession } from "@/lib/auth/cookies";
import { apiRequest } from "./client";

const redirectMock = vi.fn((path: string) => {
  throw new Error(`NEXT_REDIRECT:${path}`);
});
vi.mock("next/navigation", () => ({ redirect: (path: string) => redirectMock(path) }));

const STORE = "9b3376ca-0000-4000-8000-000000000001";
let sessionCookie: string | undefined;
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-app-path": "/dashboard/products" }),
  cookies: async () => ({ get: (name: string) => (name === "inventory_session" && sessionCookie ? { value: sessionCookie } : undefined) }),
}));

const fetchMock = vi.fn();
global.fetch = fetchMock;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("apiRequest y la tienda de la sesión (Fase 2)", () => {
  afterEach(() => {
    fetchMock.mockReset();
    redirectMock.mockClear();
    sessionCookie = undefined;
  });

  it("manda la tienda de la sesión con el token", async () => {
    sessionCookie = serializeSession({ id: "u1", email: "a@b.c", store_id: STORE });
    fetchMock.mockResolvedValueOnce(json({ ok: true }));
    await apiRequest("/products", { token: "t" });
    expect((fetchMock.mock.calls[0][1].headers as Headers).get("x-store-id")).toBe(STORE);
  });

  it("no la manda sin token ni pisa la que ya viene", async () => {
    sessionCookie = serializeSession({ id: "u1", email: "a@b.c", store_id: STORE });
    fetchMock.mockResolvedValue(json({ ok: true }));
    await apiRequest("/auth/login", { method: "POST", body: {} });
    await apiRequest("/sync/push", { token: "t", headers: { "x-store-id": "otra" } });
    expect((fetchMock.mock.calls[0][1].headers as Headers).get("x-store-id")).toBeNull();
    expect((fetchMock.mock.calls[1][1].headers as Headers).get("x-store-id")).toBe("otra");
  });

  it("una cookie rara no manda nada", async () => {
    sessionCookie = "no-es-base64-json";
    fetchMock.mockResolvedValueOnce(json({ ok: true }));
    await apiRequest("/products", { token: "t" });
    expect((fetchMock.mock.calls[0][1].headers as Headers).get("x-store-id")).toBeNull();
  });

  it("si la tienda de la sesión ya no es de la persona, renueva y vuelve a la página", async () => {
    sessionCookie = serializeSession({ id: "u1", email: "a@b.c", store_id: STORE });
    fetchMock.mockResolvedValueOnce(json({ detail: "x", code: "store_context_mismatch" }, 409));
    await expect(apiRequest("/products", { token: "t" })).rejects.toThrow("NEXT_REDIRECT:/api/auth/renew");
    expect(redirectMock.mock.calls[0][0]).toContain("next=%2Fdashboard%2Fproducts");
  });

  it("otros 409 se devuelven a quien llamó", async () => {
    fetchMock.mockResolvedValueOnce(json({ detail: "Ya existe" }, 409));
    const result = await apiRequest("/products", { token: "t" });
    expect(result.ok).toBe(false);
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
