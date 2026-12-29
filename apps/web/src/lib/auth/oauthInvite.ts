import { authCookieOptions } from "./cookies";

/**
 * Invitación desde la que se tocó "Continuar con Google".
 *
 * Google no devuelve nada nuestro, así que el enlace de la invitación espera en una cookie
 * corta (httpOnly, 15 min) entre `/api/auth/oauth/google` y `/api/auth/oauth/callback`, que
 * se lo pasa al backend: la persona se une a esa tienda (si el correo de Google es el invitado).
 */
export const OAUTH_INVITE_COOKIE = "oauth_invite";
export const OAUTH_INVITE_MAX_AGE = 15 * 60;

/** El token de una invitación (lo que va después de /invite/), o null si no parece uno. */
export function inviteTokenOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.trim();
  return /^[A-Za-z0-9_-]{8,200}$/.test(token) ? token : null;
}

export function oauthInviteCookieOptions() {
  return authCookieOptions(OAUTH_INVITE_MAX_AGE);
}

/** Por qué Google no pudo usar la invitación, para la pantalla de la invitación. */
export type GoogleInviteProblem = "other_account" | "unavailable" | "failed";

export function googleInviteProblem(status: number): GoogleInviteProblem {
  if (status === 403) return "other_account";
  if (status === 404 || status === 409) return "unavailable";
  return "failed";
}
