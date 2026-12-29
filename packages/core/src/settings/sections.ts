// Secciones de Configuración (tableros A · Configuración y P10): tres grupos, el buscador del
// índice y sus resúmenes. Las comparten la web y el celular, para que se vean iguales; cada app
// pone a dónde lleva cada una (SETTINGS_HREFS en la web, la ruta en el celular).

import type { StoreFormat } from "../format/storeFormat";

export type SettingsSectionKey = "tienda" | "pais" | "sucursales" | "precios" | "catalogo" | "usuarios" | "plan" | "perfil";

export interface SettingsSection {
  key: SettingsSectionKey;
  label: string;
  /** Las dos letras del índice (tablero P10). */
  badge: string;
  /** Lo que dice debajo si no hay un resumen con datos. */
  hint: string;
  /** Palabras para el buscador ("WhatsApp" → Catálogo público). */
  keywords: string[];
  /** Solo se muestra si la tienda la tiene (Sucursales: con la función o más de una). */
  optional?: boolean;
}

export const SETTINGS_GROUPS: { title: string; sections: SettingsSection[] }[] = [
  {
    title: "Tu negocio",
    sections: [
      {
        key: "tienda",
        label: "Datos de la tienda",
        badge: "Ti",
        hint: "Nombre, dirección, teléfono",
        keywords: ["logo", "nombre", "dirección", "teléfono", "recibo"],
      },
      {
        key: "pais",
        label: "País y moneda",
        badge: "$",
        hint: "País, moneda y zona horaria",
        keywords: ["país", "moneda", "zona horaria", "hora", "bolivianos", "pesos", "dólares", "chile", "perú"],
      },
      {
        key: "sucursales",
        label: "Sucursales",
        badge: "Su",
        hint: "Tus locales, su dirección y cómo van hoy",
        keywords: ["sucursal", "sucursales", "local", "locales", "principal", "multi-sucursal"],
        optional: true,
      },
      {
        key: "precios",
        label: "Precios y descuentos",
        badge: "%",
        hint: "Descuentos al cobrar",
        keywords: ["descuento", "porcentaje", "rebaja", "cajero"],
      },
    ],
  },
  {
    title: "Ventas en línea",
    sections: [
      {
        key: "catalogo",
        label: "Catálogo público",
        badge: "Wa",
        hint: "Plantilla, destacados, WhatsApp, horario",
        keywords: ["catálogo", "whatsapp", "link", "plantilla", "horario", "colores", "pedidos", "qr de pago"],
      },
    ],
  },
  {
    title: "Equipo y cuenta",
    sections: [
      {
        key: "usuarios",
        label: "Usuarios y permisos",
        badge: "Eq",
        hint: "Quién entra y qué puede hacer",
        keywords: ["usuarios", "personas", "cajero", "dueño", "invitar", "permisos", "roles"],
      },
      {
        key: "plan",
        label: "Plan y pagos",
        badge: "Pl",
        hint: "Historial de pagos y renovación",
        keywords: ["plan", "pago", "suscripción", "prueba", "factura"],
      },
      {
        key: "perfil",
        label: "Mi perfil",
        badge: "Yo",
        hint: "Correo, contraseña, cerrar sesión",
        keywords: ["perfil", "correo", "contraseña", "cerrar sesión", "cuenta"],
      },
    ],
  },
];

export const SETTINGS_SECTIONS = SETTINGS_GROUPS.flatMap((group) => group.sections);

/** Los grupos sin las secciones opcionales que la tienda no tiene. */
export function visibleSettingsGroups(shown: Partial<Record<SettingsSectionKey, boolean>> = {}) {
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    sections: group.sections.filter((section) => !section.optional || shown[section.key]),
  })).filter((group) => group.sections.length > 0);
}

export function settingsSection(key: SettingsSectionKey) {
  return SETTINGS_SECTIONS.find((section) => section.key === key)!;
}

function fold(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** El buscador del índice: nombre, resumen y palabras de cada sección, sin acentos. */
export function filterSettingsGroups(query: string, shown: Partial<Record<SettingsSectionKey, boolean>> = {}) {
  const needle = fold(query.trim());
  const groups = visibleSettingsGroups(shown);
  if (!needle) return groups;
  return groups.map((group) => ({
    ...group,
    sections: group.sections.filter((section) =>
      [section.label, section.hint, ...section.keywords].some((text) => fold(text).includes(needle)),
    ),
  })).filter((group) => group.sections.length > 0);
}

/** "Hasta 15% · cajeros con permiso" para Precios y descuentos. */
export function discountSummary(store: {
  allow_percentage_discount: boolean;
  max_percentage_discount: string;
  allow_manual_discount: boolean;
  max_manual_discount_amount: string;
  allow_cashier_discount_override: boolean;
}, fmt: StoreFormat) {
  const parts: string[] = [];
  if (store.allow_percentage_discount) parts.push(`Hasta ${Number(store.max_percentage_discount)}%`);
  if (store.allow_manual_discount) {
    parts.push(`hasta ${fmt.currencySymbol} ${fmt.formatNumber(Number(store.max_manual_discount_amount), { maximumFractionDigits: 2 })}`);
  }
  if (parts.length === 0) return "Sin descuentos al cobrar";
  if (store.allow_cashier_discount_override) parts.push("cajeros con permiso");
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "2 personas · 1 invitación pendiente". */
export function teamSummary(people: number, pendingInvitations: number) {
  const parts = [people === 1 ? "1 persona" : `${people} personas`];
  if (pendingInvitations > 0) {
    parts.push(pendingInvitations === 1 ? "1 invitación pendiente" : `${pendingInvitations} invitaciones pendientes`);
  }
  return parts.join(" · ");
}

const TIMEZONES: Record<string, string> = {
  "America/La_Paz": "Bolivia (La Paz) · GMT−4",
};

/** "Santiago · GMT−3": la ciudad de la zona y su diferencia con UTC hoy. */
export function timezoneText(timezone: string | null | undefined) {
  if (!timezone) return TIMEZONES["America/La_Paz"];
  if (TIMEZONES[timezone]) return TIMEZONES[timezone];
  const city = timezone.split("/").pop()!.replace(/_/g, " ");
  try {
    const offset = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "shortOffset" })
      .formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    return offset ? `${city} · ${offset.replace("-", "−")}` : city;
  } catch {
    return city;
  }
}

const PLAN_LABELS: Record<string, string> = {
  trial: "Prueba",
  active: "Suscripto",
  past_due: "Vencido",
  expired: "Suspendido",
  canceled: "Cancelado",
};

/**
 * La línea del plan arriba del índice y en la tarjeta de cuenta de Más: "Plan Prueba · quedan
 * 9 días" en la prueba, "Plan Suscripto" en los demás. Sin estado conocido, nada.
 */
export function settingsPlanLine(status: string | null | undefined, daysUntilTrialEnds: number | null | undefined) {
  const label = status ? PLAN_LABELS[status] : undefined;
  if (!label) return null;
  if (status === "trial" && daysUntilTrialEnds != null && daysUntilTrialEnds > 0) {
    return `Plan ${label} · ${daysUntilTrialEnds === 1 ? "queda 1 día" : `quedan ${daysUntilTrialEnds} días`}`;
  }
  return `Plan ${label}`;
}
