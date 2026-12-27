import type { SaleSearchParams } from "@inventory/core/sales/types";

// Las reglas de la lista viven en @inventory/core (plan móvil M6.1); acá queda lo de la web.
export * from "@inventory/core/sales/list";

/** Enlace de "Exportar": el mismo rango de la lista. */
export function exportHref(params: Pick<SaleSearchParams, "from_date" | "to_date">) {
  const query = new URLSearchParams();
  if (params.from_date) query.set("from_date", params.from_date);
  if (params.to_date) query.set("to_date", params.to_date);
  return `/api/exports/sales?${query.toString()}`;
}
