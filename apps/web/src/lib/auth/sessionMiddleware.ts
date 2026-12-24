import { NextResponse, type NextRequest } from "next/server";
import { clientIpFromHeaders } from "@/lib/http/clientIp";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  SESSION_COOKIE,
  authCookies,
  branchIdFromSession,
  storeIdFromSession,
} from "./cookies";
import { decodeJwtExp } from "./jwt";
import { APP_PATH_HEADER, RENEW_PATH, SESSION_RENEWED_HEADER, logSessionEvent } from "./renew";
import { refreshAuthSession } from "./refresh";

// Se renueva un poco antes de que venza para no mandar al backend un token que
// expira a mitad de camino. Configurable solo para poder probar la renovacion
// real sin esperar a que pase la hora de vida del token.
const REFRESH_LEEWAY_SECONDS = Number(process.env.AUTH_REFRESH_LEEWAY_SECONDS) || 60;

/**
 * Rutas de auth que manejan la sesion ellas mismas (entrar, salir, renovar...): aqui
 * no se renueva. /api/auth/me no esta: es una llamada mas del panel (el chequeo de
 * acceso de cada minuto) y antes, con la pestana sin uso, fallaba con 401 sin renovar.
 */
const SELF_MANAGED_AUTH_PATHS = [
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/register",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/auth/oauth/",
  RENEW_PATH,
];

function managesItsOwnSession(pathname: string) {
  return SELF_MANAGED_AUTH_PATHS.some((path) =>
    path.endsWith("/") ? pathname.startsWith(path) : pathname === path || pathname.startsWith(`${path}/`),
  );
}

/**
 * Renueva la sesion (access token vencido o por vencer) ANTES de que la
 * peticion llegue a los Server Components / route handlers, que no pueden
 * escribir cookies. Si aun asi el backend responde 401, apiRequest pasa por
 * RENEW_PATH antes de mandar a /login (ver app/api/auth/renew/route.ts).
 */
export async function refreshSessionIfNeeded(request: NextRequest) {
  if (managesItsOwnSession(request.nextUrl.pathname)) return NextResponse.next();

  const accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;
  if (!refreshToken) return passThrough(request);

  if (accessToken) {
    const exp = decodeJwtExp(accessToken);
    // Sin `exp` no es un JWT de Supabase (token de desarrollo): no vence.
    if (exp === null) return passThrough(request);
    if (exp - Date.now() / 1000 > REFRESH_LEEWAY_SECONDS) return passThrough(request);
  }

  const result = await refreshAuthSession(refreshToken, {
    clientIp: clientIpFromHeaders(request.headers),
    storeId: storeIdFromSession(request.cookies.get(SESSION_COOKIE)?.value),
    branchId: branchIdFromSession(request.cookies.get(SESSION_COOKIE)?.value),
  });

  if (result.status !== "ok") {
    logSessionEvent("session_refresh", { result: result.status, path: request.nextUrl.pathname });
  }
  if (result.status === "unavailable") return passThrough(request);
  if (result.status === "invalid") return sessionExpired(request);

  // Las cookies nuevas tienen que llegar a los Server Components de ESTA misma
  // peticion (por eso se escriben tambien en `request`) y al navegador (response).
  const cookies = authCookies(result.auth);
  for (const { name, value } of cookies) request.cookies.set(name, value);
  const response = passThrough(request, true);
  for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
  return response;
}

/**
 * Sigue con la peticion, diciendo a la pagina en que direccion esta (APP_PATH_HEADER):
 * apiRequest la usa para volver ahi despues de renovar. Se escribe siempre aqui, asi
 * que el navegador no puede inventarla.
 */
function passThrough(request: NextRequest, renewed = false) {
  const url = request.nextUrl.clone();
  url.searchParams.delete("_rsc");
  const headers = new Headers(request.headers);
  headers.set(APP_PATH_HEADER, `${url.pathname}${url.search}`);
  headers.set(SESSION_RENEWED_HEADER, renewed ? "1" : "0");
  return NextResponse.next({ request: { headers } });
}

function sessionExpired(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return clearSession(NextResponse.json({ message: "Sesión expirada" }, { status: 401 }));
  }
  return expiredRedirect(request);
}

/** A /login con "sesión expirada", sin cookies de sesion. */
export function expiredRedirect(request: NextRequest) {
  return clearSession(NextResponse.redirect(publicUrl(request, "/login?session=expired")));
}

function clearSession(response: NextResponse) {
  response.cookies.delete(ACCESS_TOKEN_COOKIE);
  response.cookies.delete(REFRESH_TOKEN_COOKIE);
  response.cookies.delete(SESSION_COOKIE);
  return response;
}

/**
 * URL absoluta (Next no acepta redirecciones relativas en el middleware) con el
 * host que vio el visitante. Detras de Traefik/Docker `request.url` suele traer
 * el host interno (0.0.0.0:3010), asi que se prefieren las cabeceras del proxy.
 */
export function publicUrl(request: NextRequest, pathAndQuery: string) {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const protocol = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  const origin = host ? `${protocol}://${host}` : request.nextUrl.origin;
  return new URL(pathAndQuery, origin);
}
