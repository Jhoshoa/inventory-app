import type { UserRole } from "@inventory/core/auth";

export type { UserRole };

export interface AuthUser {
  id: string;
  email: string;
  store_id?: string;
  /** Sucursal con la que entra (Fase 1d): nombra la base sin conexión. Las sesiones de
   * antes no la traen hasta renovarse. */
  branch_id?: string | null;
  store_name?: string | null;
  /** Tiendas donde trabaja hoy (Fase 2). Con 2 o más se muestra dónde está y cómo cambiar. */
  stores_count?: number | null;
  /** Nombre de la sucursal y cuántas tiene la persona en esta tienda (Fase 3b). */
  branch_name?: string | null;
  branches_count?: number | null;
  /** Fase 3c: la sucursal de la sesión es la Principal. */
  branch_is_primary?: boolean | null;
  full_name?: string | null;
  role?: UserRole;
  is_active?: boolean;
  trial_expires_at?: string | null;
  days_until_trial_ends?: number | null;
  subscription_status?: string | null;
  access_status?: string | null;
  /** Plan Internacional: país, moneda y formato del negocio. Las sesiones de antes no los
   * traen (se usa Bolivia, ver lib/format/storeLocale.ts). */
  country?: string | null;
  currency?: string | null;
  locale?: string | null;
  timezone?: string | null;
  currency_decimals?: number | null;
  phone_prefix?: string | null;
  tax_id_label?: string | null;
}

export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  user: AuthUser;
}

export interface LoginPayload {
  email: string;
  password: string;
}
