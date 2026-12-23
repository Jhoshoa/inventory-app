import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serializeSession, storeIdFromSession } from "./cookies";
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
