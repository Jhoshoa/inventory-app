import type { StoreFormat } from "./storeFormat";

/** Precio de la etiqueta: "Bs. 14.00" como siempre en Bolivia; otra moneda, con su formato
 * ("$1.250", "S/ 14.00"). */
export function labelPrice(price: string, fmt?: Pick<StoreFormat, "locale" | "formatCurrencyText">) {
  if (!fmt || fmt.locale.currency === "BOB") return `Bs. ${price}`;
  return fmt.formatCurrencyText(price);
}
