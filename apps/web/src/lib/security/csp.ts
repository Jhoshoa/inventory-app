/**
 * La Content-Security-Policy de la web. Se arma en el build (next.config.ts lee las NEXT_PUBLIC_*).
 *
 * Las fotos se sirven desde Cloudinary y, para las tiendas en Cloudflare R2, desde el dominio
 * público del bucket (NEXT_PUBLIC_PHOTOS_URL, el mismo valor que R2_PUBLIC_URL de la API).
 * Solo se agrega el origen (https://host), nunca una ruta ni algo que rompa la política.
 */
export function photosOrigin(raw: string | undefined | null): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  // Solo nombres de dominio comunes: nada de comodines ni caracteres que cambien la política.
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(url.host)) return null;
  return url.origin;
}

export function contentSecurityPolicy(photosUrl?: string | null): string {
  const images = ["'self'", "data:", "blob:", "https://res.cloudinary.com"];
  const r2 = photosOrigin(photosUrl);
  if (r2 && !images.includes(r2)) images.push(r2);
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-eval' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${images.join(" ")}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    "form-action 'self'",
  ].join("; ");
}
