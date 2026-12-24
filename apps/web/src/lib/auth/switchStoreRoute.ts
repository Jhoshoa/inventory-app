import { NextResponse, type NextRequest } from "next/server";
import {
  ACCESS_TOKEN_COOKIE,
  AUTH_COOKIE_MAX_AGE_SECONDS,
  SESSION_COOKIE,
  authCookieOptions,
  serializeSession,
} from "@/lib/auth/cookies";
import type { AuthUser } from "@/lib/auth/types";
import { getBackendApiUrl } from "@/lib/env/server";
import { clientIpFromHeaders, forwardedForHeaders } from "@/lib/http/clientIp";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMEOUT_MS = 15_000;

/**
 * Cambiar de tienda sin cerrar sesión (plan de sucursales §6.2, Fase 2). La API revisa que
 * la persona trabaje ahí y devuelve la sesión de esa tienda; aquí solo se guarda en la
 * cookie (los tokens no cambian: dicen quién es la persona, no dónde trabaja).
 */
export async function switchStoreRoute(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { store_id?: unknown; branch_id?: unknown } | null;
  const storeId = typeof body?.store_id === "string" ? body.store_id : "";
  if (!UUID_PATTERN.test(storeId)) {
    return NextResponse.json({ message: "Tienda no válida" }, { status: 400 });
  }
  // Fase 3b: la sucursal a la que entra (sin ella, la de siempre en esa tienda).
  const branchId = typeof body?.branch_id === "string" ? body.branch_id : null;
  if (branchId !== null && !UUID_PATTERN.test(branchId)) {
    return NextResponse.json({ message: "Sucursal no válida" }, { status: 400 });
  }
  const token = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  if (!token) return NextResponse.json({ message: "Tu sesión terminó. Vuelve a entrar." }, { status: 401 });

  let response: Response;
  try {
    response = await fetch(`${getBackendApiUrl()}/api/v1/session/context`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        ...forwardedForHeaders(clientIpFromHeaders(request.headers)),
      },
      body: JSON.stringify(branchId ? { store_id: storeId, branch_id: branchId } : { store_id: storeId }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return NextResponse.json({ message: "No se pudo conectar. Revisa tu internet e intenta de nuevo." }, { status: 503 });
  }

  const payload = (await response.json().catch(() => null)) as { user?: AuthUser; detail?: unknown } | null;
  if (!response.ok || !payload?.user?.store_id) {
    const message = typeof payload?.detail === "string" ? payload.detail : "No se pudo cambiar de tienda. Intenta de nuevo.";
    return NextResponse.json({ message }, { status: response.ok ? 502 : response.status });
  }

  const result = NextResponse.json({ store_id: payload.user.store_id, store_name: payload.user.store_name ?? null });
  result.cookies.set(SESSION_COOKIE, serializeSession(payload.user), authCookieOptions(AUTH_COOKIE_MAX_AGE_SECONDS));
  return result;
}
