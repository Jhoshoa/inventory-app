import type { ProductLocationSummary } from "../products/locations";
import { isDiscountExpired } from "./pricing";
import type { PosProduct } from "./types";

/** Lo que Vender necesita de un producto del catálogo guardado (Dexie en la web, SQLite en el móvil). */
export interface PosCatalogRecord {
  id: string;
  name: string;
  price: string;
  stock: number;
  unit: string;
  qr_code: string | null;
  discount_type: "percentage" | "fixed" | null;
  discount_value: string;
  discount_ends_at?: string | null;
  effective_price: string;
  locations?: ProductLocationSummary[];
}

/** Producto guardado en el equipo → producto de Vender. Sin conexión el descuento puede vencer después del último sync: se recalcula al leer. */
export function toPosProductAt(product: PosCatalogRecord, now: Date): PosProduct {
  const expired = isDiscountExpired(product.discount_ends_at, now);
  return {
    id: product.id,
    name: product.name,
    price: product.price,
    stock: product.stock,
    unit: product.unit,
    qr_code: product.qr_code,
    discount_type: expired ? null : product.discount_type,
    discount_value: expired ? "0" : product.discount_value,
    effective_price: expired ? product.price : product.effective_price,
    locations: product.locations ?? [],
  };
}

/** Igual que `toPosProductAt` con la hora actual. Un solo parámetro: se puede usar en `.map(toPosProduct)`. */
export function toPosProduct(product: PosCatalogRecord): PosProduct {
  return toPosProductAt(product, new Date());
}
