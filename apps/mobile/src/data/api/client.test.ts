import { createApiClient, retryAfterSeconds, type SessionContext } from "./client";
import { ApiError } from "./errors";

const json = (status: number, body: unknown) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(fetchImpl: jest.Mock, overrides: Partial<Parameters<typeof createApiClient>[0]> = {}) {
  const session: SessionContext = { accessToken: "old", storeId: "store-1", branchId: "branch-1" };
  const callbacks = { refreshSession: jest.fn(async () => true), onSessionExpired: jest.fn(), onUpdateRequired: jest.fn() };
  const client = createApiClient({
    baseUrl: "http://api.test",
    clientPlatform: "android",
    clientVersion: "0.1.0",
    getSession: () => session,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    ...callbacks,
    ...overrides,
  });
  return { client, session, ...callbacks, ...overrides };
}

describe("cliente de la API", () => {
  it("manda la sesión, la tienda, la sucursal y la versión de la app", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(200, { ok: true }));
    const { client } = setup(fetchImpl);

    await client.request("/products", { query: { q: "arroz", empty: "", none: null } });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("http://api.test/api/v1/products?q=arroz");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer old",
      "X-Store-Id": "store-1",
      "X-Branch-Id": "branch-1",
      "X-Client-Platform": "android",
      "X-Client-Version": "0.1.0",
    });
  });

  it("una llamada puede cambiar o quitar la sucursal de la sesión (envío de ventas por sucursal)", async () => {
    const fetchImpl = jest.fn().mockImplementation(async () => json(200, {}));
    const { client } = setup(fetchImpl);
    await client.request("/sync/push", { method: "POST", body: {}, headers: { "X-Branch-Id": "branch-2" } });
    await client.request("/sync/push", { method: "POST", body: {}, headers: { "X-Branch-Id": null } });
    expect(fetchImpl.mock.calls[0][1].headers["X-Branch-Id"]).toBe("branch-2");
    expect(fetchImpl.mock.calls[1][1].headers).not.toHaveProperty("X-Branch-Id");
    expect(fetchImpl.mock.calls[1][1].headers["X-Store-Id"]).toBe("store-1");
  });

  it("login y refresh van sin Bearer", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(200, {}));
    const { client } = setup(fetchImpl);
    await client.request("/auth/login", { method: "POST", body: { email: "a@b.c" }, auth: false });
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it("con 401 renueva UNA vez para todas las llamadas que esperan y reintenta", async () => {
    let token = "old";
    const fetchImpl = jest.fn(async (_url: string, init: RequestInit) =>
      (init.headers as Record<string, string>).Authorization === "Bearer new" ? json(200, { ok: true }) : json(401, { detail: "vencido" }),
    );
    const refreshSession = jest.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      token = "new";
      return true;
    });
    const { client } = setup(fetchImpl, { refreshSession, getSession: () => ({ accessToken: token, storeId: null, branchId: null }) });

    const results = await Promise.all([client.request("/a"), client.request("/b"), client.request("/c")]);

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it("si la renovación falla, la sesión venció", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(401, { detail: "no" }));
    const { client, onSessionExpired } = setup(fetchImpl, { refreshSession: jest.fn(async () => false) });

    await expect(client.request("/a")).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    expect(onSessionExpired).toHaveBeenCalled();
  });

  it("426 pide actualizar la app", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(426, { error: "app_update_required", detail: "Hay una versión nueva" }));
    const { client, onUpdateRequired } = setup(fetchImpl);

    await expect(client.request("/a")).rejects.toMatchObject({ status: 426, code: "update_required", message: "Hay una versión nueva" });
    expect(onUpdateRequired).toHaveBeenCalled();
  });

  it("sin red da un error claro (y no cierra la sesión)", async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new TypeError("Network request failed"));
    const { client, onSessionExpired } = setup(fetchImpl);

    const error = await client.request("/a").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).isOffline).toBe(true);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it("corta las llamadas que tardan demasiado", async () => {
    const fetchImpl = jest.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    const { client } = setup(fetchImpl, { timeoutMs: 20 });

    await expect(client.request("/lento")).rejects.toMatchObject({ code: "timeout" });
  });

  it("muestra el mensaje del backend (detail en texto o en lista)", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(json(409, { detail: "La moneda no se puede cambiar" }))
      .mockResolvedValueOnce(json(422, { detail: [{ msg: "Value error, Email inválido" }] }))
      .mockResolvedValueOnce(json(500, "<html>"));
    const { client } = setup(fetchImpl);

    await expect(client.request("/a")).rejects.toThrow("La moneda no se puede cambiar");
    await expect(client.request("/a")).rejects.toThrow("Email inválido");
    await expect(client.request("/a")).rejects.toThrow("El servidor tuvo un problema");
  });
});

describe("límite de peticiones (429)", () => {
  const limited = (seconds: string | null, body: unknown = { error: "rate_limited", detail: "Hay demasiadas solicitudes desde tu conexión. Intenta de nuevo en unos segundos." }) =>
    new Response(JSON.stringify(body), {
      status: 429,
      headers: { "content-type": "application/json", ...(seconds === null ? {} : { "retry-after": seconds }) },
    });

  it("si la espera es corta, espera lo que pide el servidor y reintenta sin avisar (también un POST)", async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(limited("3")).mockResolvedValueOnce(json(201, { id: "venta-1" }));
    const sleep = jest.fn(async () => undefined);
    const { client } = setup(fetchImpl, { sleep });

    await expect(client.request("/sales", { method: "POST", body: { items: [] } })).resolves.toEqual({ id: "venta-1" });
    expect(sleep).toHaveBeenCalledWith(3000, undefined);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("si la espera es larga, no se queda colgado: avisa con el mensaje y los segundos", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(limited("120", { error: "rate_limited", detail: "Intenta de nuevo en 2 minutos." }));
    const sleep = jest.fn(async () => undefined);
    const { client } = setup(fetchImpl, { sleep });

    const error = await client.request("/products").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, code: "rate_limited", retryAfter: 120, message: "Intenta de nuevo en 2 minutos." });
    expect(sleep).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reintenta una sola vez: si sigue limitado, avisa", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(limited("1"));
    const { client } = setup(fetchImpl, { sleep: async () => undefined });

    await expect(client.request("/products")).rejects.toMatchObject({ status: 429, retryAfter: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("sin Retry-After no espera y usa el mensaje del servidor", async () => {
    const fetchImpl = jest.fn().mockResolvedValue(limited(null));
    const { client } = setup(fetchImpl, { sleep: jest.fn() });

    await expect(client.request("/products")).rejects.toMatchObject({
      status: 429,
      message: "Hay demasiadas solicitudes desde tu conexión. Intenta de nuevo en unos segundos.",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("retryAfterSeconds", () => {
  it("entiende segundos y fechas HTTP", () => {
    expect(retryAfterSeconds("7")).toBe(7);
    expect(retryAfterSeconds(" 0 ")).toBe(0);
    const now = Date.parse("2026-12-31T10:00:00Z");
    expect(retryAfterSeconds("Thu, 31 Dec 2026 10:00:30 GMT", now)).toBe(30);
    expect(retryAfterSeconds("Thu, 31 Dec 2026 09:00:00 GMT", now)).toBe(0);
    expect(retryAfterSeconds("pronto")).toBeNull();
    expect(retryAfterSeconds(null)).toBeNull();
  });
});
