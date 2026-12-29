import { directionLabels, SORT_FIELD_LABEL, type ProductSortField, type SortDirection } from "@inventory/core/products";
import type { StockFilter } from "@/data/db/catalogRepository";

// Filtros de la lista de Productos (tablero P01, como la web en el celular): chips de stock,
// y en "Filtros" la categoría y el orden.

export interface ListFilters {
  stock: StockFilter;
  /** Nombre de la categoría; null = todas. */
  category: string | null;
  sort: ProductSortField;
  direction: SortDirection;
}

export const DEFAULT_FILTERS: ListFilters = { stock: "all", category: null, sort: "name", direction: "asc" };

export const SORT_FIELDS = Object.keys(SORT_FIELD_LABEL) as ProductSortField[];

/** Lo que está dentro de "Filtros" (el número del botón): categoría y orden distinto de A → Z. */
export function sheetFilterCount(filters: ListFilters) {
  return (filters.category ? 1 : 0) + (filters.sort !== "name" || filters.direction !== "asc" ? 1 : 0);
}

/** Al cambiar el campo: "Actualizado" empieza por lo más nuevo; el resto de menor a mayor (como la web). */
export function withSort(filters: ListFilters, sort: ProductSortField): ListFilters {
  return { ...filters, sort, direction: sort === "updated_at" ? "desc" : "asc" };
}

export function sortLabel(filters: ListFilters) {
  return `${SORT_FIELD_LABEL[filters.sort]} ${directionLabels(filters.sort)[filters.direction]}`;
}

export function hasFilters(filters: ListFilters, query: string) {
  return Boolean(query.trim()) || filters.stock !== "all" || !!filters.category;
}
