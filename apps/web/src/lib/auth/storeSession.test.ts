import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { branchIdFromSession, serializeSession, storeIdFromSession } from "./cookies";
import { refreshAuthSession, resetRefreshStateForTests } from "./refresh";

const STORE = "9b3376ca-0000-4000-8000-000000000001";

describe("storeIdFromSession", () => {
  it("lee la tienda de la cookie de sesión", () => {
    expect(storeIdFromSession(serializeSession({ id: "u", email: "a@b.c", store_id: STORE }))).toBe(STORE);
  });

  it.each([undefined, null, "", "basura", serializeSession({ id: "u", email: "a@b.c", store_id: "no-uuid" })])(
    "devuelve null con %s",
    (raw) => {
      expect(storeIdFromSession(raw as string | undefined)).toBeNull();
    },
  );
});

describe("renovar con la tienda de este equipo", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    resetRefreshStateForTests();
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("manda x-store-id para que renovar no cambie de tienda", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: "a", refresh_token: "r", user: { id: "u", email: "e" } }), { status: 200 }),
    );
    await refreshAuthSession("refresh-1", { storeId: STORE });
    expect(fetchMock.mock.calls[0][1].headers["x-store-id"]).toBe(STORE);
  });

  it("sin tienda no inventa la cabecera", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: "a", refresh_token: "r", user: { id: "u", email: "e" } }), { status: 200 }),
    );
    await refreshAuthSession("refresh-2");
    expect(fetchMock.mock.calls[0][1].headers["x-store-id"]).toBeUndefined();
  });
});

describe("la sucursal de este equipo (Fase 3b)", () => {
  const BRANCH = "9b3376ca-0000-4000-8000-00000000000b";
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    resetRefreshStateForTests();
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("lee la sucursal de la cookie y solo si es un id", () => {
    expect(branchIdFromSession(serializeSession({ id: "u", email: "a@b.c", store_id: STORE, branch_id: BRANCH }))).toBe(BRANCH);
    expect(branchIdFromSession(serializeSession({ id: "u", email: "a@b.c", branch_id: "x" }))).toBeNull();
    expect(branchIdFromSession(serializeSession({ id: "u", email: "a@b.c" }))).toBeNull();
  });

  it("manda x-branch-id para que renovar no cambie de sucursal", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: "a", refresh_token: "r", user: { id: "u", email: "e" } }), { status: 200 }),
    );
    await refreshAuthSession("refresh-b", { storeId: STORE, branchId: BRANCH });
    expect(fetchMock.mock.calls[0][1].headers["x-branch-id"]).toBe(BRANCH);
    expect(fetchMock.mock.calls[0][1].headers["x-store-id"]).toBe(STORE);
  });
});
