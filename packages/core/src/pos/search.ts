import { searchText } from "../text/search";

/**
 * ¿El producto coincide con lo que se escribió en Vender? Por nombre sin importar tildes ni
 * mayúsculas ("azucar" encuentra "Azúcar"), o por código de barras exacto. Lo usan la
 * búsqueda sin conexión de la web y la del móvil.
 */
export function matchesPosQuery(product: { name: string; qr_code: string | null }, query: string): boolean {
  const term = searchText(query);
  if (!term) return false;
  if (searchText(product.name).includes(term)) return true;
  const code = (product.qr_code ?? "").trim().toLowerCase();
  return code !== "" && code === query.trim().toLowerCase();
}
