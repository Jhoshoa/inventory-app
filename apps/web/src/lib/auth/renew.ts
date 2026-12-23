/**
 * Renovar la sesion una vez antes de mandar a /login.
 *
 * El middleware renueva la sesion antes de cada pagina, pero si el backend igual
 * responde 401 (un token que vencio justo, una carrera entre pestanas o equipos...),
 * apiRequest mandaba directo a /login aunque el refresh token siguiera sirviendo: la
 * sesion "se cerraba sola". Ahora pasa por RENEW_PATH, que renueva y vuelve a la misma
 * pagina; solo si la sesion de verdad ya no sirve termina en /login.
 */
export const RENEW_PATH = "/api/auth/renew";

/** Direccion de la pagina en curso; la escribe el middleware (sessionMiddleware.ts). */
export const APP_PATH_HEADER = "x-app-path";

/** "1" si el middleware renovo la sesion en esta peticion; para el diagnostico de 401. */
export const SESSION_RENEWED_HEADER = "x-session-renewed";

/**
 * Marca de "ya se renovo hace un momento": si vuelve a haber 401 enseguida, la sesion
 * no sirve y se va a /login en lugar de renovar en bucle.
 */
export const RENEW_GUARD_COOKIE = "inventory_session_renewed";
export const RENEW_GUARD_SECONDS = 30;

const FALLBACK_PATH = "/dashboard";

/** Solo direcciones de esta misma app: nunca otro sitio ni la propia ruta de renovar. */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return FALLBACK_PATH;
  try {
    const base = "http://app.invalid";
    const url = new URL(value, base);
    if (url.origin !== base || url.pathname.startsWith("/api/")) return FALLBACK_PATH;
    return `${url.pathname}${url.search}`;
  } catch {
    return FALLBACK_PATH;
  }
}

export function renewUrl(currentPath: string | null | undefined): string {
  return `${RENEW_PATH}?next=${encodeURIComponent(safeNextPath(currentPath))}`;
}

/**
 * Linea de log (JSON, una por evento) para seguir en produccion por que se cerro una
 * sesion: docker logs <web> | grep session_. Nunca lleva tokens ni datos personales.
 */
export function logSessionEvent(event: string, details: Record<string, string | number | boolean | null>) {
  console.warn(JSON.stringify({ event, at: new Date().toISOString(), ...details }));
}
