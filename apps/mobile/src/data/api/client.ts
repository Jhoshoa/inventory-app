import { ApiError, messageFromBody, OFFLINE_MESSAGE } from "./errors";

/**
 * Cliente HTTP de la app (ARQUITECTURA.md §3.4). Todo lo que habla con la API pasa por acá:
 * - cabeceras de sesión (Bearer, tienda y sucursal del equipo) y de versión de la app;
 * - tiempo máximo por llamada (una red mala no deja la pantalla colgada);
 * - 401: una sola renovación a la vez para todas las llamadas que esperan, y se reintenta;
 * - 426: avisa que hay que actualizar la app.
 */
export interface SessionContext {
  accessToken: string | null;
  storeId: string | null;
  branchId: string | null;
}

export interface ApiClientOptions {
  baseUrl: string;
  clientPlatform: string;
  clientVersion: string;
  getSession: () => SessionContext;
  /** Renueva el access token; devuelve false si la sesión ya no sirve. */
  refreshSession: () => Promise<boolean>;
  onSessionExpired: () => void;
  onUpdateRequired: () => void;
  fetchImpl?: typeof fetch;
  /** Para las pruebas: esperar sin reloj real. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  timeoutMs?: number;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  /** false: login, refresh y lo público (sin Bearer ni reintento por 401). */
  auth?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Cabeceras de esta llamada; `null` quita una de la sesión (p. ej. la sucursal de una venta vieja). */
  headers?: Record<string, string | null>;
}

export function createApiClient(options: ApiClientOptions) {
  // Se busca `fetch` en cada llamada (no al crear el cliente): así se puede reemplazar en las pruebas.
  const fetchImpl: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const sleep = options.sleep ?? sleepFor;
  let refreshing: Promise<boolean> | null = null;

  function refreshOnce(): Promise<boolean> {
    if (!refreshing) {
      refreshing = options.refreshSession().finally(() => {
        refreshing = null;
      });
    }
    return refreshing;
  }

  function url(path: string, query?: RequestOptions["query"]) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
    }
    const qs = search.toString();
    return `${options.baseUrl}/api/v1${path}${qs ? `?${qs}` : ""}`;
  }

  async function send(path: string, request: RequestOptions): Promise<Response> {
    const session = options.getSession();
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Client-Platform": options.clientPlatform,
      "X-Client-Version": options.clientVersion,
    };
    // Con FormData (subir una foto) el Content-Type con su "boundary" lo pone fetch.
    const isForm = typeof FormData !== "undefined" && request.body instanceof FormData;
    if (request.body !== undefined && !isForm) headers["Content-Type"] = "application/json";
    if (request.auth !== false && session.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
    if (session.storeId) headers["X-Store-Id"] = session.storeId;
    if (session.branchId) headers["X-Branch-Id"] = session.branchId;
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      if (value === null) delete headers[name];
      else headers[name] = value;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs ?? options.timeoutMs ?? 15000);
    const abortFromCaller = () => controller.abort();
    request.signal?.addEventListener("abort", abortFromCaller);
    try {
      return await fetchImpl(url(path, request.query), {
        method: request.method ?? "GET",
        headers,
        body: request.body === undefined ? undefined : isForm ? (request.body as FormData) : JSON.stringify(request.body),
        signal: controller.signal,
      });
    } catch {
      if (request.signal?.aborted) throw new ApiError("Cancelado", 0, "aborted");
      if (controller.signal.aborted) throw new ApiError("La conexión está muy lenta. Intenta de nuevo.", 0, "timeout");
      throw new ApiError(OFFLINE_MESSAGE, 0, "network");
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", abortFromCaller);
    }
  }

  async function request<T>(path: string, request: RequestOptions = {}): Promise<T> {
    let response = await send(path, request);

    if (response.status === 401 && request.auth !== false) {
      const renewed = await refreshOnce();
      if (!renewed) {
        options.onSessionExpired();
        throw new ApiError("Tu sesión venció. Vuelve a entrar.", 401, "unauthorized");
      }
      response = await send(path, request);
    }

    // Límite de peticiones: el servidor no ejecutó nada, así que reintentar es seguro para
    // cualquier método. Si la espera es corta se espera y se reintenta una vez, sin avisar.
    if (response.status === 429) {
      const wait = retryAfterSeconds(response.headers.get("retry-after"));
      if (wait !== null && wait <= MAX_SILENT_WAIT_SECONDS && !request.signal?.aborted) {
        await sleep(wait * 1000, request.signal);
        response = await send(path, request);
      }
    }

    const body = await readBody(response);
    if (response.ok) return body as T;

    if (response.status === 426) {
      options.onUpdateRequired();
      throw new ApiError(messageFromBody(426, body), 426, "update_required", body);
    }
    if (response.status === 401 && request.auth !== false) options.onSessionExpired();
    if (response.status === 429) {
      const wait = retryAfterSeconds(response.headers.get("retry-after"));
      throw new ApiError(messageFromBody(429, body), 429, "rate_limited", body, wait ?? undefined);
    }
    const code = response.status === 401 ? "unauthorized" : response.status === 402 ? "read_only" : "http";
    throw new ApiError(messageFromBody(response.status, body), response.status, code, body);
  }

  return { request };
}

/** Hasta cuántos segundos se espera en silencio ante un 429 antes de mostrar el aviso. */
export const MAX_SILENT_WAIT_SECONDS = 10;

/** `Retry-After` en segundos (número o fecha HTTP); null si no viene o no se entiende. */
export function retryAfterSeconds(header: string | null, now: number = Date.now()): number | null {
  if (!header) return null;
  const value = header.trim();
  if (/^\d+$/.test(value)) return Number(value);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done);
  });
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export type ApiClient = ReturnType<typeof createApiClient>;
