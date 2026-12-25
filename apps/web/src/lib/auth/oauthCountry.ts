import { REGISTER_COUNTRIES } from "@/lib/countries";
import { authCookieOptions } from "./cookies";

/**
 * País elegido en "Crear tienda" antes de tocar "Crear con Google" (plan Internacional).
 *
 * Google no devuelve nada nuestro, así que el país espera en una cookie corta (httpOnly,
 * 15 min) entre `/api/auth/oauth/google` y `/api/auth/oauth/callback`, que se lo pasa al
 * backend. Solo se usa si esa cuenta crea una tienda nueva; si no, se ignora.
 */
export const OAUTH_COUNTRY_COOKIE = "oauth_country";
export const OAUTH_COUNTRY_MAX_AGE = 15 * 60;

/** Un país del registro ("CL"), o null si no es uno conocido. */
export function registerCountryOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return REGISTER_COUNTRIES.some((country) => country.code === code) ? code : null;
}

export function oauthCountryCookieOptions() {
  return authCookieOptions(OAUTH_COUNTRY_MAX_AGE);
}
