import type { StoreLocationValues } from "@inventory/core/catalog/locations";

// Las reglas viven en packages/core (plan móvil F4); acá queda lo del formulario de la web.
export type { StoreLocationValues } from "@inventory/core/catalog/locations";
export { locationConflictField, locationLabel, storeLocationPayload, validateStoreLocation } from "@inventory/core/catalog/locations";

function clean(value: FormDataEntryValue | null) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

export function formDataToStoreLocationValues(formData: FormData): StoreLocationValues {
  return { zone: clean(formData.get("zone")), shelf: clean(formData.get("shelf")), level: clean(formData.get("level")) };
}
