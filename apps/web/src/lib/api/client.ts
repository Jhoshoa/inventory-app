import { cookies as requestCookies, headers as requestHeaders } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, branchIdFromSession, storeIdFromSession } from "@/lib/auth/cookies";
import { decodeJwtExp } from "@/lib/auth/jwt";
import { APP_PATH_HEADER, SESSION_RENEWED_HEADER, logSessionEvent, renewUrl } from "@/lib/auth/renew";
import { getBackendApiUrl } from "@/lib/env/server";
import { clientIpFromHeaders } from "@/lib/http/clientIp";
import { ApiError, errorFromResponse } from "./errors";

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError };

export type ApiRequestOptions = Omit<RequestInit, "body"> & {
  body?: unknown;
  token?: string;
  timeoutMs?: number;
  /**
   * IP del visitante que se reenvia al backend (para sus rate limiters).
   * Si se omite se toma de la peticion en curso; `null` desactiva el reenvio.
   */
  clientIp?: string | null;
};

/** Hasta cuántos segundos espera el servidor web ante un 429 antes de mostrar el aviso. */
export const MAX_SILENT_WAIT_SECONDS = 3;

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<ApiResult<T>> {
  const headers = new Headers(options.headers);

  if (options.body !== undefined && !headers.has("content-type") && !(options.body instanceof FormData)) {
    headers.set("content-type", "application/json");
  }

  if (options.token) {
    headers.set("authorization", `Bearer ${options.token}`);
    // La tienda de la sesión de este equipo (Fase 2): con varias tiendas, la API usa esta
    // y no la que se haya elegido en otro equipo.
    // Lo mismo con la sucursal (Fase 3b): el stock, la caja y las ventas son de la
    // sucursal elegida en este equipo.
    if (!headers.has("x-store-id") || !headers.has("x-branch-id")) {
      const context = await sessionContext();
      const proposedStore = headers.get("x-store-id");
      if (context.storeId && !proposedStore) headers.set("x-store-id", context.storeId);
      // La sucursal de la sesión solo vale para la tienda de la sesión.
      const sameStore = !proposedStore || proposedStore === context.storeId;
      if (context.branchId && sameStore && !headers.has("x-branch-id")) headers.set("x-branch-id", context.branchId);
    }
  }

  const {
    timeoutMs = 20000,
    token,
    body,
    signal: callerSignal,
    clientIp,
    ...fetchOptions
  } = options;

  // Sin esto el backend ve siempre la IP del contenedor web y sus limites por
  // IP (login, formularios publicos...) se comparten entre todos los usuarios.
  const forwardedIp = await resolveClientIp(clientIp);
  if (forwardedIp && !headers.has("x-forwarded-for")) {
    headers.set("x-forwarded-for", forwardedIp);
  }

  const doFetch = async (): Promise<ApiResult<unknown>> => {
    try {
      const response = await fetch(`${getBackendApiUrl()}/api/v1${path}`, {
        ...fetchOptions,
        headers,
        body: serializeBody(body),
        cache: "no-store",
        signal: callerSignal ?? AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        return { ok: false, error: await errorFromResponse(response) };
      }

      if (response.status === 204) {
        return { ok: true, data: undefined };
      }

      return { ok: true, data: await response.json() };
    } catch (error) {
      return {
        ok: false,
        error: new ApiError({
          status: 0,
          code: "network_error",
          message: error instanceof Error ? error.message : "Network error",
          details: error,
        }),
      };
    }
  };

  let result = await doFetch();

  // Límite de peticiones con una espera corta: la API no ejecutó nada, así que se espera
  // y se reintenta una vez (cualquier método) antes de mostrar el aviso. Más que eso
  // dejaría la página colgada: se muestra el mensaje de la API, que dice cuánto falta.
  const wait = !result.ok && result.error.status === 429 ? result.error.retryAfter : undefined;
  if (wait !== undefined && wait <= MAX_SILENT_WAIT_SECONDS && !callerSignal?.aborted) {
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    result = await doFetch();
  }

  // La renovacion de la sesion la hace el middleware antes de que la peticion
  // llegue aca (aqui no se pueden guardar cookies). Si aun asi hay 401 con token,
  // se renueva una vez y se vuelve a esta pagina; solo si la sesion de verdad no
  // sirve termina en /login (src/lib/auth/renew.ts).
  // 409 store_context_mismatch / branch_context_mismatch: la tienda o la sucursal de la
  // sesión ya no es de la persona (p. ej. se desactivó la sucursal): renovar trae la
  // sesión de una donde sí trabaja.
  if (!result.ok && token && (result.error.status === 401 || isStoreMismatch(result.error))) {
    const page = await currentPage();
    // Para saber en produccion por que el backend rechazo el token (sin el token).
    const exp = decodeJwtExp(token);
    logSessionEvent("session_401", {
      api: path.split("?")[0],
      page: page.path,
      middleware: page.path !== null,
      renewedInMiddleware: page.renewed,
      tokenExpiresInSeconds: exp === null ? null : Math.round(exp - Date.now() / 1000),
    });
    redirect(renewUrl(page.path));
  }

  return result as ApiResult<T>;
}

function isStoreMismatch(error: ApiError) {
  const details = error.details as { code?: unknown } | null | undefined;
  return (
    error.status === 409 && (details?.code === "store_context_mismatch" || details?.code === "branch_context_mismatch")
  );
}

async function sessionContext(): Promise<{ storeId: string | null; branchId: string | null }> {
  try {
    const raw = (await requestCookies()).get(SESSION_COOKIE)?.value;
    return { storeId: storeIdFromSession(raw), branchId: branchIdFromSession(raw) };
  } catch (error) {
    // Fuera de una petición (tests, build) no hay sesión.
    if (isNextControlFlowError(error)) throw error;
    return { storeId: null, branchId: null };
  }
}

async function currentPage(): Promise<{ path: string | null; renewed: boolean | null }> {
  try {
    const headers = await requestHeaders();
    const renewed = headers.get(SESSION_RENEWED_HEADER);
    return { path: headers.get(APP_PATH_HEADER), renewed: renewed === null ? null : renewed === "1" };
  } catch {
    return { path: null, renewed: null };
  }
}

async function resolveClientIp(explicit: string | null | undefined) {
  if (explicit !== undefined) return explicit;

  try {
    return clientIpFromHeaders(await requestHeaders());
  } catch (error) {
    // Fuera de una peticion (tests, build) no hay IP que reenviar. Los errores
    // con que Next marca una pagina como dinamica se relanzan: no son nuestros.
    if (isNextControlFlowError(error)) throw error;
    return null;
  }
}

function isNextControlFlowError(error: unknown) {
  const digest = typeof error === "object" && error !== null && "digest" in error
    ? String((error as { digest: unknown }).digest)
    : "";
  return digest.includes("DYNAMIC_SERVER_USAGE") || digest.includes("BAILOUT_TO_CLIENT_SIDE_RENDERING");
}

function serializeBody(body: unknown) {
  if (body === undefined) return undefined;
  if (body instanceof FormData || body instanceof Blob || body instanceof ArrayBuffer) {
    return body;
  }
  if (typeof body === "string") return body;
  return JSON.stringify(body);
}
