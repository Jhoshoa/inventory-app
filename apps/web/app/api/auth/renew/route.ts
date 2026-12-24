import { NextResponse, type NextRequest } from "next/server";
import {
  REFRESH_TOKEN_COOKIE,
  SESSION_COOKIE,
  authCookieOptions,
  authCookies,
  branchIdFromSession,
  storeIdFromSession,
} from "@/lib/auth/cookies";
import { refreshAuthSession } from "@/lib/auth/refresh";
import { RENEW_GUARD_COOKIE, RENEW_GUARD_SECONDS, logSessionEvent, safeNextPath } from "@/lib/auth/renew";
import { expiredRedirect, publicUrl } from "@/lib/auth/sessionMiddleware";
import { clientIpFromHeaders } from "@/lib/http/clientIp";

export const dynamic = "force-dynamic";

/**
 * Renueva la sesion y vuelve a la pagina (ver src/lib/auth/renew.ts). Llega aqui
 * cuando el backend respondio 401 a una pagina aunque el middleware ya habia pasado.
 */
export async function GET(request: NextRequest) {
  const next = safeNextPath(request.nextUrl.searchParams.get("next"));
  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;

  // Sin refresh token, o 401 otra vez justo despues de renovar: la sesion no sirve.
  if (!refreshToken || request.cookies.has(RENEW_GUARD_COOKIE)) {
    logSessionEvent("session_renew", { result: refreshToken ? "again_right_after_renewing" : "no_refresh_token", next });
    return expiredRedirect(request);
  }

  const result = await refreshAuthSession(refreshToken, {
    clientIp: clientIpFromHeaders(request.headers),
    storeId: storeIdFromSession(request.cookies.get(SESSION_COOKIE)?.value),
    branchId: branchIdFromSession(request.cookies.get(SESSION_COOKIE)?.value),
  });
  logSessionEvent("session_renew", { result: result.status, next });

  if (result.status === "invalid") return expiredRedirect(request);
  if (result.status === "unavailable") {
    // El backend o Supabase no respondieron: no es una sesion invalida, las cookies
    // se quedan (al volver el servicio, la persona sigue con su sesion).
    return NextResponse.redirect(publicUrl(request, "/login?session=expired"));
  }

  const response = NextResponse.redirect(publicUrl(request, next));
  for (const { name, value, options } of authCookies(result.auth)) response.cookies.set(name, value, options);
  response.cookies.set(RENEW_GUARD_COOKIE, "1", authCookieOptions(RENEW_GUARD_SECONDS));
  return response;
}
