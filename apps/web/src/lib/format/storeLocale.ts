// País, moneda y formato del negocio (plan Internacional, docs/internacional/PLAN.md).
// Vienen en la sesión; una sesión de antes no los trae y queda en Bolivia, como siempre.

export interface StoreLocale {
  country: string;
  currency: string;
  locale: string;
  timezone: string;
  /** Decimales de la moneda (ISO 4217): CLP y PYG 0, el resto 2. */
  currencyDecimals: number;
  /** Prefijo telefónico del país, sin "+" ("591"). */
  phonePrefix: string;
  /** Nombre del documento fiscal en el país ("NIT", "RUT", "RUC"…). */
  taxIdLabel: string;
}

export const BOLIVIA: StoreLocale = {
  country: "BO",
  currency: "BOB",
  locale: "es-BO",
  timezone: "America/La_Paz",
  currencyDecimals: 2,
  phonePrefix: "591",
  taxIdLabel: "NIT",
};

const CODE2 = /^[A-Z]{2}$/;
const CODE3 = /^[A-Z]{3}$/;

function text(value: unknown, fallback: string, valid?: (value: string) => boolean) {
  return typeof value === "string" && value && (!valid || valid(value)) ? value : fallback;
}

function supportedLocale(value: string) {
  try {
    return Intl.NumberFormat.supportedLocalesOf([value]).length > 0;
  } catch {
    return false;
  }
}

/** Lo que trae la sesión (campos de la API en snake_case), con Bolivia para lo que falte o
 * no sirva: nunca rompe el formato de los montos. */
export function storeLocaleFrom(user: Record<string, unknown> | null | undefined): StoreLocale {
  if (!user) return BOLIVIA;
  const decimals = Number(user.currency_decimals);
  return {
    country: text(user.country, BOLIVIA.country, (v) => CODE2.test(v)),
    currency: text(user.currency, BOLIVIA.currency, (v) => CODE3.test(v)),
    locale: text(user.locale, BOLIVIA.locale, supportedLocale),
    timezone: text(user.timezone, BOLIVIA.timezone),
    currencyDecimals: Number.isInteger(decimals) && decimals >= 0 && decimals <= 3 ? decimals : BOLIVIA.currencyDecimals,
    phonePrefix: text(user.phone_prefix, BOLIVIA.phonePrefix, (v) => /^\d{1,4}$/.test(v)),
    taxIdLabel: text(user.tax_id_label, BOLIVIA.taxIdLabel),
  };
}

/** El catálogo público usa la moneda de la tienda, no la de quien mira (campos del
 * `PublicStorefrontDTO`). Los decimales salen de la moneda (ISO 4217, igual que la API). */
export function storeLocaleFromStorefront(store: {
  currency?: string | null;
  locale?: string | null;
  timezone?: string | null;
  phone_prefix?: string | null;
}): StoreLocale {
  const base = storeLocaleFrom({
    currency: store.currency,
    locale: store.locale,
    timezone: store.timezone,
    phone_prefix: store.phone_prefix,
  });
  let decimals = BOLIVIA.currencyDecimals;
  try {
    decimals = new Intl.NumberFormat(base.locale, { style: "currency", currency: base.currency }).resolvedOptions()
      .maximumFractionDigits ?? decimals;
  } catch {
    return BOLIVIA;
  }
  // El país sale de la región del locale ("es-CL" → CL): el catálogo no trae `country`.
  const region = base.locale.split("-")[1];
  const country = region && /^[A-Z]{2}$/.test(region) ? region : base.country;
  return { ...base, country, currencyDecimals: decimals };
}
