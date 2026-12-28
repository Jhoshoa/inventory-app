import { parseLabelSettings, type ProductLabelSettings } from "@inventory/core/catalog/labels";

// Las medidas y reglas viven en packages/core (plan móvil F4); acá queda guardarlas en el navegador.
export {
  DEFAULT_LABEL_SETTINGS,
  LABEL_SIZE_OPTIONS,
  MAX_LABELS_PER_PRODUCT,
  MAX_LABELS_TOTAL,
  MAX_MARGIN_MM,
  PAGE_SIZE_OPTIONS,
  calculateLabelDimensions,
  sheetCount,
  validateMargin,
} from "@inventory/core/catalog/labels";
export type { LabelDimensions, LabelPageSize, LabelSizePreset, ProductLabelSettings } from "@inventory/core/catalog/labels";

const SETTINGS_KEY = "inventory.label-settings.v1";

/** La configuración se recuerda en este equipo; si el navegador no deja guardar, se usa la de siempre. */
export function loadLabelSettings(): ProductLabelSettings {
  try {
    return parseLabelSettings(window.localStorage.getItem(SETTINGS_KEY));
  } catch {
    return parseLabelSettings(null);
  }
}

export function saveLabelSettings(settings: ProductLabelSettings) {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Modo privado o almacenamiento bloqueado: no se recuerda, pero se imprime igual.
  }
}
