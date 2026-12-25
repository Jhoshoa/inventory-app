import type { ProductFormValues } from "@inventory/core/products/types";

// Las reglas de productos viven en @inventory/core (plan móvil C2). Acá queda lo propio
// de los formularios de la web (FormData).
export * from "@inventory/core/products/schemas";

export function formDataToProductValues(formData: FormData): ProductFormValues {
  const discountType = stringValue(formData, "discount_type");
  return {
    name: stringValue(formData, "name"),
    price: stringValue(formData, "price"),
    stock: stringValue(formData, "stock"),
    category_id: stringValue(formData, "category_id"),
    category: stringValue(formData, "category"),
    min_stock: stringValue(formData, "min_stock"),
    unit: stringValue(formData, "unit") || "unidad",
    sku: stringValue(formData, "sku"),
    cost_price: stringValue(formData, "cost_price"),
    qr_code: stringValue(formData, "qr_code"),
    photo_url: stringValue(formData, "photo_url"),
    discount_type: discountType === "percentage" || discountType === "fixed" ? discountType : "",
    discount_value: stringValue(formData, "discount_value"),
    discount_ends_at: stringValue(formData, "discount_ends_at"),
    expires_on: stringValue(formData, "expires_on"),
    alert_days: stringValue(formData, "alert_days"),
  };
}

function stringValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}
