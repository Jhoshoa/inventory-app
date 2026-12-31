import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./client";

const redirectMock = vi.fn((path: string) => {
  throw new Error(`NEXT_REDIRECT:${path}`);
});
vi.mock("next/navigation", () => ({ redirect: (path: string) => redirectMock(path) }));

const requestHeadersMock = vi.fn();
vi.mock("next/headers", () => ({ headers: () => requestHeadersMock() }));

const fetchMock = vi.fn();
global.fetch = fetchMock;

describe("apiRequest", () => {
  afterEach(() => {
    fetchMock.mockReset();
    redirectMock.mockClear();
    requestHeadersMock.mockReset();
  });

  it("returns data for successful responses", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const result = await apiRequest<{ ok: boolean }>("/health");

    expect(result).toEqual({ ok: true, data: { ok: true } });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8001/api/v1/health",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("normalizes unauthorized errors", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Unauthorized" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    );

    const result = await apiRequest("/dashboard/summary");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(401);
      expect(result.error.code).toBe("unauthorized");
      expect(result.error.message).toBe("Unauthorized");
    }
  });

  it("normalizes validation errors", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: [{ loc: ["email"] }] }), {
        status: 422,
        headers: { "content-type": "application/json" },
      }),
    );

    const result = await apiRequest("/auth/login", { method: "POST" });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(422);
      expect(result.error.code).toBe("validation_error");
    }
  });

  it("reenvía al backend la IP real del visitante de la petición en curso", async () => {
    requestHeadersMock.mockResolvedValue(new Headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.7" }));
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 200 }));

    await apiRequest("/auth/login", { method: "POST", body: {} });

    expect(fetchMock.mock.calls[0][1].headers.get("x-forwarded-for")).toBe("203.0.113.7");
  });

  it("usa la IP explícita cuando se indica, y null desactiva el reenvío", async () => {
    requestHeadersMock.mockResolvedValue(new Headers({ "x-forwarded-for": "203.0.113.7" }));
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));

    await apiRequest("/x", { clientIp: "198.51.100.4" });
    await apiRequest("/x", { clientIp: null });

    expect(fetchMock.mock.calls[0][1].headers.get("x-forwarded-for")).toBe("198.51.100.4");
    expect(fetchMock.mock.calls[1][1].headers.has("x-forwarded-for")).toBe(false);
  });

  it("funciona fuera de una petición (tests, build) sin reenviar IP", async () => {
    requestHeadersMock.mockRejectedValue(new Error("headers was called outside a request scope"));
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 200 }));

    const result = await apiRequest("/health");

    expect(result.ok).toBe(true);
    expect(fetchMock.mock.calls[0][1].headers.has("x-forwarded-for")).toBe(false);
  });

  it("no se traga los errores con que Next marca una página como dinámica", async () => {
    requestHeadersMock.mockRejectedValue(
      Object.assign(new Error("Dynamic server usage"), { digest: "DYNAMIC_SERVER_USAGE" }),
    );

    await expect(apiRequest("/health")).rejects.toThrow("Dynamic server usage");
  });

  it("un 401 con token pasa por la renovación y vuelve a la misma página (no renueva por su cuenta)", async () => {
    // Renovar acá rotaría el refresh token sin poder guardar las cookies nuevas:
    // lo hace /api/auth/renew, que sí puede, y luego vuelve a esta página.
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Token inválido" }), { status: 401 }),
    );
    requestHeadersMock.mockReturnValue(new Headers({ "x-app-path": "/dashboard/sales?page=2" }));

    await expect(apiRequest("/products", { token: "vencido" })).rejects.toThrow(
      `NEXT_REDIRECT:/api/auth/renew?next=${encodeURIComponent("/dashboard/sales?page=2")}`,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("deja una línea de diagnóstico del 401, sin el token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const exp = Math.floor(Date.now() / 1000) - 30;
    const token = `cabecera.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.firma`;
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    requestHeadersMock.mockReturnValue(new Headers({ "x-app-path": "/dashboard", "x-session-renewed": "1" }));

    await expect(apiRequest("/store-day/current?x=1", { token })).rejects.toThrow("NEXT_REDIRECT");

    const line = JSON.parse(String(warn.mock.calls[0][0]));
    expect(line).toMatchObject({
      event: "session_401",
      api: "/store-day/current",
      page: "/dashboard",
      middleware: true,
      renewedInMiddleware: true,
    });
    expect(line.tokenExpiresInSeconds).toBeLessThanOrEqual(-29);
    expect(String(warn.mock.calls[0][0])).not.toContain(token);
    warn.mockRestore();
  });

  it("un 401 con token fuera de una página vuelve a Inicio después de renovar", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 401 }));

    await expect(apiRequest("/products", { token: "vencido" })).rejects.toThrow(
      `NEXT_REDIRECT:/api/auth/renew?next=${encodeURIComponent("/dashboard")}`,
    );
  });

  it("un 401 sin token (login fallido) se devuelve como error, sin redirigir", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Credenciales invalidas" }), { status: 401 }),
    );

    const result = await apiRequest("/auth/login", { method: "POST", body: {} });

    expect(result.ok).toBe(false);
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("un 402 (modo consulta) no manda al login: la sesión sigue válida", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          detail: "Tu tienda esta en modo consulta. Renueva tu plan para volver a vender y editar.",
          code: "subscription_read_only",
          access_level: "read_only",
          can_pay: true,
        }),
        { status: 402, headers: { "content-type": "application/json" } },
      ),
    );

    const result = await apiRequest("/products", { method: "POST", token: "valido", body: {} });

    expect(redirectMock).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(402);
      expect(result.error.code).toBe("payment_required");
      expect(result.error.message).toContain("modo consulta");
    }
  });
});


describe("apiRequest con límite de peticiones (429)", () => {
  afterEach(() => {
    fetchMock.mockReset();
    vi.useRealTimers();
  });

  const limited = (retryAfter: string, detail = "Intenta de nuevo en unos segundos.") =>
    new Response(JSON.stringify({ error: "rate_limited", detail, retry_after: Number(retryAfter) }), {
      status: 429,
      headers: { "content-type": "application/json", "retry-after": retryAfter },
    });

  it("espera lo que pide la API y reintenta una vez, sin mostrar error", async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(limited("2"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 1 }), { status: 200, headers: { "content-type": "application/json" } }));

    const pending = apiRequest<{ id: number }>("/products", { clientIp: null });
    await vi.advanceTimersByTimeAsync(2000);

    await expect(pending).resolves.toEqual({ ok: true, data: { id: 1 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("con una espera larga no deja la página colgada: devuelve el aviso con los segundos", async () => {
    fetchMock.mockResolvedValueOnce(limited("120", "Intenta de nuevo en 2 minutos."));

    const result = await apiRequest("/products", { clientIp: null });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ status: 429, code: "rate_limited", retryAfter: 120, message: "Intenta de nuevo en 2 minutos." });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
