// Secciones de Configuración (tableros A · Configuración y P10). Los grupos, el buscador y los
// resúmenes viven en @inventory/core, para que el celular muestre lo mismo; aquí se suma a
// dónde lleva cada sección en la web.

import {
  SETTINGS_GROUPS as CORE_GROUPS,
  discountSummary as coreDiscountSummary,
  filterSettingsGroups as coreFilter,
  teamSummary,
  timezoneText,
  visibleSettingsGroups as coreVisible,
  type SettingsSection as CoreSection,
  type SettingsSectionKey,
} from "@inventory/core/settings/sections";

import { storeFormat, type StoreFormat } from "@/lib/format/storeFormat";

export { teamSummary, timezoneText, type SettingsSectionKey };

/** "Hasta 15% · cajeros con permiso" para Precios y descuentos (la página pasa el formato de la tienda). */
export function discountSummary(store: Parameters<typeof coreDiscountSummary>[0], fmt: StoreFormat = storeFormat()) {
  return coreDiscountSummary(store, fmt);
}

export const SETTINGS_HREFS: Record<SettingsSectionKey, string> = {
  tienda: "/dashboard/settings/tienda",
  pais: "/dashboard/settings/pais",
  sucursales: "/dashboard/settings/sucursales",
  precios: "/dashboard/settings/precios",
  catalogo: "/dashboard/settings/catalogo",
  usuarios: "/dashboard/settings/usuarios",
  plan: "/dashboard/settings/billing",
  perfil: "/dashboard/settings/perfil",
};

export interface SettingsSection extends CoreSection {
  href: string;
}

type Shown = Partial<Record<SettingsSectionKey, boolean>>;

function withHrefs(groups: { title: string; sections: CoreSection[] }[]) {
  return groups.map((group) => ({
    ...group,
    sections: group.sections.map((section): SettingsSection => ({ ...section, href: SETTINGS_HREFS[section.key] })),
  }));
}

export const SETTINGS_GROUPS = withHrefs(CORE_GROUPS);

export const SETTINGS_SECTIONS = SETTINGS_GROUPS.flatMap((group) => group.sections);

/** Los grupos sin las secciones opcionales que la tienda no tiene. */
export function visibleSettingsGroups(shown: Shown = {}) {
  return withHrefs(coreVisible(shown));
}

export function settingsSection(key: SettingsSectionKey) {
  return SETTINGS_SECTIONS.find((section) => section.key === key)!;
}

/** El buscador del índice: nombre, resumen y palabras de cada sección, sin acentos. */
export function filterSettingsGroups(query: string, shown: Shown = {}) {
  return withHrefs(coreFilter(query, shown));
}
