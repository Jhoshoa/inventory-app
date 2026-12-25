// Las reglas del detalle viven en @inventory/core (plan móvil C2); la ruta es de la web.
export * from "@inventory/core/products/detail";

/** Datos para "Duplicar": todo menos SKU, código, stock y lotes (tablero P03). */
export function duplicateHref(productId: string) {
  return `/dashboard/products/new?duplicar=${encodeURIComponent(productId)}`;
}
