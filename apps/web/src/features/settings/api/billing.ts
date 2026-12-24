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
