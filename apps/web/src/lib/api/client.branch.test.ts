import { afterEach, describe, expect, it, vi } from "vitest";
import { serializeSession } from "@/lib/auth/cookies";
import { apiRequest } from "./client";

const redirectMock = vi.fn((path: string) => {
  throw new Error(`NEXT_REDIRECT:${path}`);
});
vi.mock("next/navigation", () => ({ redirect: (path: string) => redirectMock(path) }));

const STORE = "9b3376ca-0000-4000-8000-000000000001";
const BRANCH = "9b3376ca-0000-4000-8000-00000000000b";
let sessionCookie: string | undefined;
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-app-path": "/dashboard/pos" }),
  cookies: async () => ({ get: (name: string) => (name === "inventory_session" && sessionCookie ? { value: sessionCookie } : undefined) }),
}));

const fetchMock = vi.fn();
global.fetch = fetchMock;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sent = (call: number, name: string) => (fetchMock.mock.calls[call][1].headers as Headers).get(name);

describe("apiRequest y la sucursal de la sesión (Fase 3b)", () => {
  afterEach(() => {
    fetchMock.mockReset();
    redirectMock.mockClear();
    sessionCookie = undefined;
  });

  it("manda la sucursal de la sesión junto con la tienda", async () => {
    sessionCookie = serializeSession({ id: "u1", email: "a@b.c", store_id: STORE, branch_id: BRANCH });
    fetchMock.mockResolvedValueOnce(json({ ok: true }));
    await apiRequest("/products", { token: "t" });
    expect([sent(0, "x-store-id"), sent(0, "x-branch-id")]).toEqual([STORE, BRANCH]);
  });

  it("una sesión de antes (sin sucursal) no manda la cabecera", async () => {
    sessionCookie = serializeSession({ id: "u1", email: "a@b.c", store_id: STORE });
    fetchMock.mockResolvedValueOnce(json({ ok: true }));
    await apiRequest("/products", { token: "t" });
    expect(sent(0, "x-branch-id")).toBeNull();
  });

  it("no pisa la sucursal que ya viene ni la manda con otra tienda", async () => {
    sessionCookie = serializeSession({ id: "u1", email: "a@b.c", store_id: STORE, branch_id: BRANCH });
    fetchMock.mockResolvedValue(json({ ok: true }));
    await apiRequest("/sync/push", { token: "t", headers: { "x-branch-id": "otra" } });
    await apiRequest("/sync/push", { token: "t", headers: { "x-store-id": "otra-tienda" } });
    expect(sent(0, "x-branch-id")).toBe("otra");
    expect([sent(1, "x-store-id"), sent(1, "x-branch-id")]).toEqual(["otra-tienda", null]);
  });

  it("si la sucursal ya no está disponible, renueva y vuelve a la página", async () => {
    sessionCookie = serializeSession({ id: "u1", email: "a@b.c", store_id: STORE, branch_id: BRANCH });
    fetchMock.mockResolvedValueOnce(json({ detail: "x", code: "branch_context_mismatch" }, 409));
    await expect(apiRequest("/products", { token: "t" })).rejects.toThrow("NEXT_REDIRECT:/api/auth/renew");
    expect(redirectMock.mock.calls[0][0]).toContain("next=%2Fdashboard%2Fpos");
  });
});
