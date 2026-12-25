// Precio con descuento de producto (igual que la API). Lo usan Vender sin conexión en la
// web y el catálogo del móvil. Antes vivía en apps/web/src/lib/offline/syncEngine.ts.

export type DiscountType = "percentage" | "fixed";

/** El descuento de producto deja de valer al llegar su fecha (igual que en la API). */
export function isDiscountExpired(discountEndsAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!discountEndsAt) return false;
  const endsAt = new Date(discountEndsAt).getTime();
  return Number.isFinite(endsAt) && endsAt <= now.getTime();
}

export function computeEffectivePrice(
  price: string,
  discountType: DiscountType | null,
  discountValue: string,
  discountEndsAt: string | null = null,
  now: Date = new Date(),
): string {
  const priceNum = Number(price);
  const valueNum = Number(discountValue);
  if (!discountType || Number.isNaN(priceNum) || Number.isNaN(valueNum)) return price;
  if (isDiscountExpired(discountEndsAt, now)) return price;
  const discount = discountType === "percentage" ? (priceNum * valueNum) / 100 : valueNum;
  const effective = Math.max(0, priceNum - Math.min(discount, priceNum));
  return effective.toFixed(2);
}
