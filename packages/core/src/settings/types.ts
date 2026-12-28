import type { StorefrontSettings } from "./storefront";

export interface StoreResponse {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  is_active: boolean;
  /** Se cambia en País y moneda; falta en una API anterior. */
  timezone?: string;
  /** Plan Internacional (I1); faltan en una API anterior (= Bolivia). */
  country?: string;
  currency?: string;
  locale?: string;
  allow_percentage_discount: boolean;
  max_percentage_discount: string;
  allow_manual_discount: boolean;
  max_manual_discount_amount: string;
  allow_cashier_discount_override: boolean;
  /** Permisos extra que el dueño le dio al cajero, p. ej. "sales.void_own" (falta en una API anterior). */
  cashier_permissions?: string[];
  /** Aviso de vencimiento por defecto de los lotes nuevos (B4). */
  default_alert_days: number;
  storefront_enabled: boolean;
  storefront_slug: string | null;
  storefront_tier: string;
  storefront_logo_url: string | null;
  storefront_banner_url: string | null;
  storefront_color_primary: string | null;
  storefront_color_secondary: string | null;
  storefront_description: string | null;
  storefront_whatsapp: string | null;
  storefront_payment_qr_url: string | null;
  storefront_payment_instructions: string | null;
  storefront_settings: StorefrontSettings;
}

export interface StorefrontFormValues {
  enabled: boolean;
  slug: string;
  colorPrimary: string;
  colorSecondary: string;
  description: string;
  whatsapp: string;
  paymentInstructions: string;
  settings: StorefrontSettings;
}

export interface StoreFormValues {
  name: string;
  address: string;
  phone: string;
}

export interface DiscountPolicyFormValues {
  allowPercentageDiscount: boolean;
  maxPercentageDiscount: string;
  allowManualDiscount: boolean;
  maxManualDiscountAmount: string;
  allowCashierDiscountOverride: boolean;
}

export interface CountryOption {
  code: string;
  name: string;
  currency: string;
  currencies: string[];
  locale: string;
  timezones: string[];
  phone_prefix: string;
  tax_id_label: string;
}

export interface CurrencyOption {
  code: string;
  name: string;
  decimals: number;
}

export interface StoreLocaleSettings {
  country: string;
  currency: string;
  locale: string;
  timezone: string;
  currency_locked: boolean;
  timezone_locked: boolean;
  countries: CountryOption[];
  currencies: CurrencyOption[];
}
