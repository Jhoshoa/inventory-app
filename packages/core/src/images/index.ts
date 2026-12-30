/**
 * Tamaño de la foto según dónde se muestra.
 *
 * Las fotos se guardan una sola vez (en Cloudinary, hasta 800 px). Mostrar esa foto entera en
 * una miniatura de 48 px baja ~150 KB en vez de ~10 KB: con muchas visitas al catálogo eso
 * acaba con la transferencia del plan. Cloudinary arma versiones chicas al vuelo si se le pide
 * en la dirección, y las guarda en su caché: solo la primera vez cuenta como transformación.
 *
 * - `thumb`: listas, Vender, miniaturas (cuadrada, 200 px: nítida hasta 3x en un cuadro de 64).
 * - `card`: tarjetas del catálogo y logos (hasta 600 px de ancho, sin recortar).
 * - `large`: la foto en grande (hasta 1080 px, sin recortar).
 *
 * `f_auto` entrega WebP o AVIF si el navegador o el teléfono los aceptan; `q_auto` la calidad
 * más liviana que no se nota.
 *
 * Las fotos en Cloudflare R2 no se achican al vuelo: la API guarda las tres versiones al subir
 * (`.../thumb.webp`, `.../card.webp`, `.../large.webp`) y la base guarda la de `large`. Acá solo
 * se cambia el final. Cualquier otra dirección se devuelve igual.
 */
export type PhotoSize = "thumb" | "card" | "large";

export const PHOTO_TRANSFORMS: Record<PhotoSize, string> = {
  thumb: "c_fill,w_200,h_200,f_auto,q_auto",
  card: "c_limit,w_600,f_auto,q_auto",
  large: "c_limit,w_1080,f_auto,q_auto",
};

const CLOUDINARY_IMAGE = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/;
// Una foto de R2 guardada por la API: https://<dominio>/<carpeta>/large.webp
const R2_VARIANT = /^(https:\/\/[^?#]+\/)(?:thumb|card|large)\.webp$/;
const OURS = new Set(Object.values(PHOTO_TRANSFORMS));

export function photoUrl(url: string | null | undefined, size: PhotoSize): string | null {
  if (!url) return null;
  const r2 = R2_VARIANT.exec(url);
  if (r2) return `${r2[1]}${size}.webp`;
  const match = CLOUDINARY_IMAGE.exec(url);
  if (!match) return url;
  const [, base, rest] = match;
  // Ya pedida con uno de nuestros tamaños: no encadenar otro.
  if (OURS.has(rest.split("/")[0])) return url;
  return `${base}${PHOTO_TRANSFORMS[size]}/${rest}`;
}
