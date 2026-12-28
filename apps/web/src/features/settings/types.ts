// Los tipos de la tienda viven en packages/core (plan móvil F2).
export type { CountryOption, CurrencyOption, DiscountPolicyFormValues, StoreFormValues, StorefrontFormValues, StoreLocaleSettings, StoreResponse } from "@inventory/core/settings/types";
import type { StoreLocaleSettings } from "@inventory/core/settings/types";

export type StorefrontState = {
  ok: boolean;
  message: string;
  fieldErrors: Record<string, string>;
};

export type DiscountPolicyState = {
  ok: boolean;
  message: string;
  fieldErrors: Record<string, string>;
};

export type StoreEditorState = {
  ok: boolean;
  message: string;
  fieldErrors: Record<string, string>;
};

export type CheckoutState =
  | { ok: true; storeName: string; billingNit: string | null; subscriptionStatus: string }
  | { ok: false; message: string };

export type StoreLocaleState =
  | { ok: true; settings: StoreLocaleSettings }
  | { ok: false; message: string };
