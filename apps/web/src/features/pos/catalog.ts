import { openOfflineDb, type OfflineProduct } from "@/lib/offline/db";
import { toPosProduct } from "@inventory/core/pos/catalog";
import type { PosProduct } from "./types";

export { toPosProduct };


const TOP_KEY = "pos.top-products.v1";
export const TOP_PRODUCTS_SHOWN = 8;

/**
 * "Más vendidos" (tablero A · POS): los ids vienen del reporte de ventas de 30 días y
 * se guardan en el equipo para usarlos sin conexión; los datos (precio, stock) salen
 * del catálogo guardado, así también funciona sin internet.
 */
export async function loadTopProducts(freshIds: string[] | null): Promise<PosProduct[]> {
  let ids = freshIds;
  try {
    if (ids && ids.length > 0) window.localStorage.setItem(TOP_KEY, JSON.stringify(ids));
    else ids = JSON.parse(window.localStorage.getItem(TOP_KEY) ?? "[]") as string[];
  } catch {
    ids = ids ?? [];
  }
  if (!ids || ids.length === 0) return [];
  try {
    const found = await (await openOfflineDb()).products.bulkGet(ids.slice(0, TOP_PRODUCTS_SHOWN));
    return found.filter((product): product is OfflineProduct => Boolean(product) && !product!.deleted).map(toPosProduct);
  } catch {
    return [];
  }
}
