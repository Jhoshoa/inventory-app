import { parseMoney } from "../format/currency";
import { alertDaysOrStoreDefault } from "./schemas";
import type { ProductFormValues } from "./types";

// Lo que se manda a la API al crear, editar y ajustar stock. Lo usan la web (Server
// Actions) y el teléfono (M5), así los dos mandan exactamente lo mismo. Los valores ya
// pasaron por validateProductForm / validateStockAdjustment.

/** "18,50" → "18.50" con los decimales de la moneda ("1.250" en CLP es 1250). El porcentaje de descuento siempre admite decimales. */
function moneyFor(currencyDecimals: number, discountType: string) {
  const read = (value: string, decimals: number) => {
    const parsed = parseMoney(value, decimals);
    return parsed.ok ? parsed.value : value;
  };
  return {
    amount: (value: string) => read(value, currencyDecimals),
    discount: (value: string) => read(value, discountType === "percentage" ? 2 : currencyDecimals),
  };
}

function nullable(value: string) {
  return value.trim() ? value.trim() : null;
}

/** Fin del descuento: hasta el final de ese día (como en la web). */
export function discountEndsAtIso(dateOnly: string): string | null {
  return dateOnly ? `${dateOnly}T23:59:59.999Z` : null;
}

/** POST /products. `photo_url` va null: la foto se sube aparte (POST /products/{id}/photo). */
export function productCreatePayload(values: ProductFormValues, currencyDecimals: number) {
  const money = moneyFor(currencyDecimals, values.discount_type);
  return {
    name: values.name.trim(),
    price: money.amount(values.price),
    stock: Number(values.stock),
    category_id: nullable(values.category_id),
    category: nullable(values.category),
    min_stock: values.min_stock ? Number(values.min_stock) : 1,
    unit: values.unit.trim() || "unidad",
    sku: nullable(values.sku),
    cost_price: values.cost_price ? money.amount(values.cost_price) : null,
    photo_url: null,
    qr_code: nullable(values.qr_code),
    discount_type: values.discount_type || null,
    discount_value: values.discount_type ? money.discount(values.discount_value) || "0" : "0",
    discount_ends_at: values.discount_type ? discountEndsAtIso(values.discount_ends_at) : null,
    ...(values.expires_on
      ? { expires_on: values.expires_on, alert_days: alertDaysOrStoreDefault(values.alert_days) }
      : {}),
  };
}

/** PATCH /products/{id}. El stock no va: se cambia con un ajuste (queda en el historial). */
export function productUpdatePayload(values: ProductFormValues, currencyDecimals: number) {
  const money = moneyFor(currencyDecimals, values.discount_type);
  return {
    name: values.name.trim(),
    price: money.amount(values.price),
    category_id: nullable(values.category_id),
    category: nullable(values.category),
    min_stock: values.min_stock ? Number(values.min_stock) : 1,
    unit: values.unit.trim() || "unidad",
    sku: nullable(values.sku),
    cost_price: values.cost_price ? money.amount(values.cost_price) : null,
    photo_url: null,
    qr_code: nullable(values.qr_code),
    discount_type: values.discount_type || null,
    discount_value: values.discount_type ? money.discount(values.discount_value) || "0" : null,
    remove_discount: !values.discount_type,
    discount_ends_at: values.discount_type ? discountEndsAtIso(values.discount_ends_at) : null,
  };
}

/** PATCH /products/{id}/stock. `quantity` ya lleva el signo (Agregar +, Descontar −). */
export function stockAdjustmentPayload(input: {
  quantity: string;
  reason: string;
  expiresOn?: string;
  alertDays?: string;
  batchId?: string;
}) {
  return {
    quantity: Number(input.quantity),
    reason: input.reason.trim() || null,
    ...(input.expiresOn ? { expires_on: input.expiresOn, alert_days: alertDaysOrStoreDefault(input.alertDays ?? "") } : {}),
    ...(input.batchId ? { batch_id: input.batchId } : {}),
  };
}
