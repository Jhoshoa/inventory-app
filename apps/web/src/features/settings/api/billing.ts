import { apiRequest } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";

export interface BillingStatus {
  subscription_status: string;
  access_status: string;
  trial_expires_at: string | null;
  days_until_trial_ends: number | null;
  next_billing_date: string | null;
  days_until_next_billing: number | null;
  grace_days_remaining: number | null;
  is_trial: boolean;
  is_expired: boolean;
  should_warn: boolean;
  /** Sin cobro (la tienda no paga plan). */
  billing_exempt?: boolean;
  /** Fase 5a: lo que paga al mes, en líneas (la misma cuenta que usa la plataforma). */
  plan_name?: string | null;
  monthly_amount?: string | null;
  price_source?: string | null;
  price_lines?: PriceLine[];
  active_branches?: number;
  /** Fase 5b: + a favor, − debe; y los cargos por pagar con su cuenta. */
  balance?: string;
  pending_charges?: PendingCharge[];
}

export interface PendingCharge {
  id: string;
  concept: string;
  amount: string;
  remaining: string;
  created_at: string;
  lines: PriceLine[];
}

export interface PriceLine {
  kind: "plan" | "promotion" | "custom" | "extra_branches" | string;
  concept: string;
  quantity: number;
  unit_price: string;
  amount: string;
}

export async function getBillingStatus(): Promise<BillingStatus> {
  const token = await getAuthToken();
  const result = await apiRequest<BillingStatus>("/billing/status", {
    method: "GET",
    token: token ?? undefined,
  });
  if (!result.ok) throw result.error;
  return result.data;
}

/** Una línea del historial del dueño: tipo de evento y fechas, nunca notas internas ni correos del personal. */
export interface BillingHistoryEntry {
  id: string;
  kind: string;
  actor: "store" | "team" | "system";
  created_at: string;
  details: { months?: number; next_billing_date?: string; grace_ends_at?: string; trial_expires_at?: string };
}

export async function getBillingHistory(): Promise<BillingHistoryEntry[]> {
  const token = await getAuthToken();
  const result = await apiRequest<{ items: BillingHistoryEntry[] }>("/billing/history", {
    method: "GET",
    token: token ?? undefined,
  });
  if (!result.ok) throw result.error;
  return result.data.items;
}


/** Fase 5c: una solicitud del dueño (otro negocio, más sucursales o una función). */
export interface StoreRequestItem {
  id: string;
  kind: "new_store" | "more_branches" | "feature";
  status: "open" | "approved" | "rejected";
  store_name: string | null;
  feature_key: string | null;
  /** Fase 5e: el nombre del catálogo (lo manda la API). */
  feature_name: string | null;
  branches_wanted: number | null;
  note: string | null;
  decision_note: string | null;
  created_at: string;
  decided_at: string | null;
}

/** Fase 5e: las funciones que se pueden pedir, con su nombre (el catálogo es la única lista). */
export interface FeatureOption {
  key: string;
  name: string;
  description: string;
}

export async function getFeatureOptions(): Promise<FeatureOption[]> {
  const token = await getAuthToken();
  const result = await apiRequest<FeatureOption[]>("/billing/feature-options", { method: "GET", token: token ?? undefined });
  if (!result.ok) throw result.error;
  return result.data;
}

export async function getMyRequests(): Promise<StoreRequestItem[]> {
  const token = await getAuthToken();
  const result = await apiRequest<StoreRequestItem[]>("/billing/requests", { method: "GET", token: token ?? undefined });
  if (!result.ok) throw result.error;
  return result.data;
}

/** "Mi cuenta": cada negocio del dueño con su plan, próximo cobro y saldo. */
export interface MyStores {
  stores: {
    store_id: string;
    name: string;
    current: boolean;
    plan_name: string | null;
    monthly_amount: string | null;
    billing_exempt: boolean;
    subscription_status: string;
    access_level: string;
    next_billing_date: string | null;
    trial_expires_at: string | null;
    balance: string;
  }[];
  monthly_total: string;
  balance_total: string;
}

export async function getMyStores(): Promise<MyStores> {
  const token = await getAuthToken();
  const result = await apiRequest<MyStores>("/billing/my-stores", { method: "GET", token: token ?? undefined });
  if (!result.ok) throw result.error;
  return result.data;
}
