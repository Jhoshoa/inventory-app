/** Reglas de Configuración de la tienda: las mismas que revisa el backend, para avisar antes de enviar. */
import { parseMoney } from "../format/currency";
import { validateInternationalPhone } from "../format/phone";
import { WEEKDAYS, type StorefrontSettings } from "./storefront";
import type { DiscountPolicyFormValues, StoreFormValues, StorefrontFormValues } from "./types";

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])?$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function validateStoreForm(values: StoreFormValues): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!values.name.trim()) {
    errors.name = "El nombre de la tienda es requerido";
  } else if (values.name.trim().length > 100) {
    errors.name = "El nombre no puede pasar de 100 caracteres";
  }

  if (values.address && values.address.length > 255) {
    errors.address = "La dirección no puede pasar de 255 caracteres";
  }

  const phoneError = validateInternationalPhone(values.phone ?? "");
  if (phoneError) errors.phone = phoneError;

  return errors;
}

export function validateStorefrontForm(values: StorefrontFormValues): Record<string, string> {
  const errors: Record<string, string> = {};

  const slug = values.slug.trim();
  if (values.enabled && !slug) {
    errors.slug = "Elige el link antes de encender el catálogo";
  } else if (slug && !SLUG_RE.test(slug)) {
    errors.slug = "Solo minúsculas, números y guiones, sin empezar ni terminar en guion (mín. 3 caracteres)";
  }

  if (values.colorPrimary && !HEX_COLOR_RE.test(values.colorPrimary)) {
    errors.colorPrimary = "Ingresa un color hex válido, ej. #2563EB.";
  }
  if (values.colorSecondary && !HEX_COLOR_RE.test(values.colorSecondary)) {
    errors.colorSecondary = "Ingresa un color hex válido, ej. #2563EB.";
  }

  if (values.description.length > 280) {
    errors.description = "La descripción no puede pasar de 280 caracteres";
  }

  // Codigo de pais + numero: wa.me no abre el chat con un numero local.
  const whatsappError = validateInternationalPhone(values.whatsapp);
  if (whatsappError) errors.whatsapp = whatsappError;

  if (values.paymentInstructions.length > 280) {
    errors.paymentInstructions = "Las instrucciones no pueden pasar de 280 caracteres";
  }

  return { ...errors, ...validateStorefrontSettings(values.settings) };
}

const MAPS_URL_RE = /^(https?:\/\/)?(maps\.app\.goo\.gl\/|maps\.google\.com\/|(www\.)?google\.com\/maps|goo\.gl\/maps)/i;

/** Lo mismo que valida StorefrontSettingsDTO en el backend, para avisar antes de enviar. */
export function validateStorefrontSettings(settings: StorefrontSettings): Record<string, string> {
  const errors: Record<string, string> = {};

  const announcement = settings.announcement_text ?? "";
  if (settings.announcement_enabled && !announcement) {
    errors.announcementText = "Escribe el texto del anuncio o apágalo";
  } else if (announcement.length > 140) {
    errors.announcementText = "El anuncio no puede pasar de 140 caracteres";
  }

  if ((settings.address ?? "").length > 200) {
    errors.address = "La dirección no puede pasar de 200 caracteres";
  }
  if (settings.maps_url && !MAPS_URL_RE.test(settings.maps_url)) {
    errors.mapsUrl = "Pega el link que te da Google Maps al tocar Compartir";
  }

  if (settings.featured_product_ids.length > 10) {
    errors.featured = "Puedes destacar hasta 10 productos";
  }

  settings.hours?.forEach((day, index) => {
    if (!day.is_open) return;
    if (!day.opens_at || !day.closes_at) {
      errors[`hours.${index}`] = `${WEEKDAYS[index]}: indica la hora de apertura y de cierre`;
    } else if (day.opens_at === day.closes_at) {
      errors[`hours.${index}`] = `${WEEKDAYS[index]}: la apertura y el cierre no pueden ser iguales`;
    }
  });

  return errors;
}

/** `decimals`: los de la moneda del negocio para la rebaja máxima ("5,00"; sin centavos "5.000"). */
export function validateDiscountPolicyForm(values: DiscountPolicyFormValues, decimals = 2): Record<string, string> {
  const errors: Record<string, string> = {};

  // Se escribe como en Bolivia ("12,50"); también se acepta punto.
  const maxPercentage = Number(values.maxPercentageDiscount.replace(",", "."));
  if (values.maxPercentageDiscount.trim() && (Number.isNaN(maxPercentage) || maxPercentage < 0 || maxPercentage > 100)) {
    errors.maxPercentageDiscount = "Escribe un porcentaje entre 0 y 100";
  } else if (values.allowPercentageDiscount && (!maxPercentage || maxPercentage <= 0)) {
    errors.maxPercentageDiscount = "Define un máximo mayor a 0 para habilitar esta opción.";
  }

  const parsedAmount = parseMoney(values.maxManualDiscountAmount, decimals);
  const maxAmount = parsedAmount.ok ? Number(parsedAmount.value) : NaN;
  if (values.maxManualDiscountAmount.trim() && !parsedAmount.ok) {
    errors.maxManualDiscountAmount = decimals === 0 ? "Escribe el monto como 5.000" : "Escribe el monto como 5,00";
  } else if (values.allowManualDiscount && (!maxAmount || maxAmount <= 0)) {
    errors.maxManualDiscountAmount = "Define un monto máximo mayor a 0 para habilitar esta opción.";
  }

  return errors;
}

const SETTINGS_FIELD_KEYS: Record<string, string> = {
  announcement_text: "announcementText",
  address: "address",
  maps_url: "mapsUrl",
  facebook: "facebook",
  instagram: "instagram",
  tiktok: "tiktok",
  featured_product_ids: "featured",
};

/** Errores 422 del backend sobre storefront_settings, como errores de campo del formulario. */
export function storefrontServerErrors(details: unknown): Record<string, string> {
  const detail = (details as { detail?: unknown } | null)?.detail;
  if (!Array.isArray(detail)) return {};
  const errors: Record<string, string> = {};
  for (const item of detail as Array<{ loc?: unknown[]; msg?: string }>) {
    const loc = item.loc ?? [];
    if (loc[1] !== "storefront_settings" || !item.msg) continue;
    const message = item.msg.replace(/^Value error, /, "");
    const field = typeof loc[2] === "string" ? loc[2] : undefined;
    if (field === "hours") {
      errors[typeof loc[3] === "number" ? `hours.${loc[3]}` : "hours"] = message;
    } else if (field && SETTINGS_FIELD_KEYS[field]) {
      errors[SETTINGS_FIELD_KEYS[field]] = message;
    } else {
      errors.settings = message;
    }
  }
  return errors;
}
