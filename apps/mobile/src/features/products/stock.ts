import type { CatalogProduct } from "@/data/db/catalogRepository";

/** Etiqueta y color del stock (mismos criterios que la web: agotado ≤ 0, poco ≤ mínimo). */
export function stockBadge(product: Pick<CatalogProduct, "stock" | "minStock" | "unit">): { label: string; tone: "danger" | "warning" | "neutral" } {
  if (product.stock <= 0) return { label: "Agotado", tone: "danger" };
  const text = quantity(product.stock, product.unit);
  if (product.stock <= product.minStock) return { label: `Quedan ${text}`, tone: "warning" };
  return { label: text, tone: "neutral" };
}

/** "1 unidad", "0 unidades", "3 cajas", "2 kg". */
export function quantity(count: number, unit: string): string {
  return `${count} ${count === 1 ? unit : pluralUnit(unit)}`.trim();
}

function pluralUnit(unit: string): string {
  if (!unit) return "";
  if (unit === "unidad") return "unidades";
  return /[aeiou]$/i.test(unit) ? `${unit}s` : unit;
}
