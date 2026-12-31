import { isIP } from "node:net";

/**
 * IP real del visitante, tal como la deja el proxy de Dokploy (Traefik).
 *
 * Traefik agrega la IP desde la que le llegó la conexión **al final** de
 * `x-forwarded-for`; lo anterior lo puede escribir el propio navegador (inventado),
 * así que se toma el último valor y nunca el primero. Se valida que sea una IP para
 * no reenviar texto arbitrario al backend, que la usa como clave de sus límites.
 */
export function clientIpFromHeaders(headers: Pick<Headers, "get">): string | null {
  const forwarded = headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  if (forwarded && isIP(forwarded)) return forwarded;

  const real = headers.get("x-real-ip")?.trim();
  if (real && isIP(real)) return real;

  return null;
}

export function forwardedForHeaders(ip: string | null | undefined): Record<string, string> {
  return ip ? { "x-forwarded-for": ip } : {};
}
