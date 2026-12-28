import type { UserRole } from "@inventory/core/auth";

/** El `user` que devuelven login, refresh y /session/context (mismo formato que la web). */
export interface SessionUser {
  id: string;
  email: string;
  full_name?: string | null;
  role?: UserRole;
  permissions?: string[] | null;
  store_id?: string;
  store_name?: string | null;
  stores_count?: number | null;
  branch_id?: string | null;
  branch_name?: string | null;
  branches_count?: number | null;
  branch_is_primary?: boolean | null;
  access_status?: string | null;
  /** Nivel calculado por la API (el que hace cumplir con 402): full | read_only | archived | blocked. */
  access_level?: string | null;
  /** Por qué (AccessReason): "deletion_requested" = se pidió borrar la cuenta (B2). */
  access_reason?: string | null;
  subscription_status?: string | null;
  days_until_trial_ends?: number | null;
  country?: string | null;
  currency?: string | null;
  locale?: string | null;
  timezone?: string | null;
  currency_decimals?: number | null;
  phone_prefix?: string | null;
  tax_id_label?: string | null;
  [key: string]: unknown;
}

export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  user: SessionUser;
}

export type AccessLevel = "full" | "read_only" | "archived";

/**
 * Igual que la web (features/subscription/access.ts): lo desconocido es acceso completo.
 * Primero el nivel calculado (`access_level`): un pedido de borrado (B2) deja la tienda en
 * solo lectura sin cambiar `access_status`. Sesiones guardadas de antes no lo traen.
 */
export function accessLevel(user: SessionUser | null | undefined): AccessLevel {
  const value = user?.access_level ?? user?.access_status;
  return value === "read_only" || value === "archived" ? value : "full";
}

/** La tienda está en solo lectura porque se pidió borrar la cuenta (no por el plan). */
export function deletionRequested(user: SessionUser | null | undefined): boolean {
  return accessLevel(user) !== "full" && user?.access_reason === "deletion_requested";
}
