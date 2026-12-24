import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { branchIdFromSession, storeIdFromSession } from "@/lib/auth/cookies";
import { switchStoreRoute as POST } from "./switchStoreRoute";

const STORE = "9b3376ca-0000-4000-8000-000000000002";
const fetchMock = vi.fn();

function request(body: unknown, cookie = "inventory_access_token=tok") {
  return new NextRequest("http://localhost:3010/api/session/store", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

describe("POST /api/session/store", () => {
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("guarda en la cookie la sesión de la tienda elegida", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ user: { id: "u", email: "e", store_id: STORE, store_name: "Tienda B" } }), { status: 200 }),
    );
    const response = await POST(request({ store_id: STORE }));
    expect(response.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:8001/api/v1/session/context");
    expect(init.headers.authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body)).toEqual({ store_id: STORE });
    const cookie = response.cookies.get("inventory_session");
    expect(storeIdFromSession(cookie?.value)).toBe(STORE);
    expect(cookie?.httpOnly).toBe(true);
  });

  it("pasa el motivo de la API y no toca la cookie", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Ya no tienes acceso a esa tienda" }), { status: 403 }));
    const response = await POST(request({ store_id: STORE }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: "Ya no tienes acceso a esa tienda" });
    expect(response.cookies.get("inventory_session")).toBeUndefined();
  });

  it("rechaza una tienda que no es un id y una petición sin sesión", async () => {
    vi.stubGlobal("fetch", fetchMock);
    expect((await POST(request({ store_id: "../admin" }))).status).toBe(400);
    expect((await POST(request({ store_id: STORE }, ""))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sin backend responde 503 con un mensaje claro", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    const response = await POST(request({ store_id: STORE }));
    expect(response.status).toBe(503);
  });
});

describe("POST /api/session/store con sucursal (Fase 3b)", () => {
  const BRANCH = "9b3376ca-0000-4000-8000-00000000000b";
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("pide la sucursal elegida y guarda la sesión que vuelve", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ user: { id: "u", email: "e", store_id: STORE, branch_id: BRANCH, branch_name: "Centro" } }), {
        status: 200,
      }),
    );
    const response = await POST(request({ store_id: STORE, branch_id: BRANCH }));
    expect(response.status).toBe(200);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ store_id: STORE, branch_id: BRANCH });
    expect(branchIdFromSession(response.cookies.get("inventory_session")?.value)).toBe(BRANCH);
  });

  it("rechaza una sucursal que no es un id sin llamar a la API", async () => {
    vi.stubGlobal("fetch", fetchMock);
    expect((await POST(request({ store_id: STORE, branch_id: "../x" }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
