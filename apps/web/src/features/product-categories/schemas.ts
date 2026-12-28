import type { ProductCategoryFormValues } from "./types";

// Las reglas viven en packages/core (plan móvil F4); acá queda lo del formulario de la web.
export { CATEGORY_LIMITS, categoryConflictField, nextSku, suggestSkuPrefix, validateProductCategoryForm } from "@inventory/core/catalog/categories";

export function formDataToProductCategoryValues(formData: FormData): ProductCategoryFormValues {
  return {
    name: stringValue(formData, "name").replace(/\s+/g, " "),
    sku_prefix: stringValue(formData, "sku_prefix").toUpperCase(),
  };
}

function stringValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}
