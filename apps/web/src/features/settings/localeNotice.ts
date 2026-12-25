import { timezoneLabel } from "@/features/store-day/cash/cashRegister";
import type { StoreLocaleSettings } from "./types";

/**
 * Aviso "¿tu negocio está en Bolivia?" mientras la moneda todavía se puede cambiar (plan
 * Internacional). Una tienda creada con Google, o desde una app vieja, queda en Bolivia sin
 * que nadie lo elija; la moneda se fija al abrir la primera caja. Este aviso sale en el Inicio
 * y en el diálogo de la primera apertura hasta entonces.
 */
export interface LocaleNotice {
  countryName: string;
  currency: string;
  /** "Bolivia (La Paz)", "Santiago". */
  zone: string;
}

/** null si la moneda ya quedó fija (o no se pudo leer): no se avisa nada. */
export function localeNotice(settings: StoreLocaleSettings | null | undefined): LocaleNotice | null {
  if (!settings || settings.currency_locked) return null;
  const country = settings.countries.find((item) => item.code === settings.country);
  return {
    countryName: country?.name ?? settings.country,
    currency: settings.currency,
    zone: timezoneLabel(settings.timezone),
  };
}

export const LOCALE_SETTINGS_HREF = "/dashboard/settings/pais";
