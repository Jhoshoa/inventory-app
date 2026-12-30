"use client";

import type {
  AccountStore,
  PaymentPreview,
  PhotoProvider,
  PlanChangePreview,
  Proration,
  StoreCharge,
  StorePhotoProvider,
} from "./types";

// Acciones del panel desde el navegador, por el proxy /api/platform/* (cookie de sesión).
// La API decide permisos y escribe el registro; aquí solo se manda y se muestra el error.

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; status: number; message: string };

const FALLBACK = "No se pudo completar. Prueba de nuevo.";

/** Texto del error de FastAPI: `detail` como texto, como lista de validación o como objeto con `message`. */
export function errorMessage(body: unknown): string {
  if (!body || typeof body !== "object") return FALLBACK;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail.length) {
    const first = detail[0] as { msg?: unknown };
    return typeof first?.msg === "string" ? first.msg.replace(/^Value error, /, "") : FALLBACK;
  }
  if (detail && typeof detail === "object" && typeof (detail as { message?: unknown }).message === "string") {
    return (detail as { message: string }).message;
  }
  return FALLBACK;
}

async function call<T>(method: "GET" | "POST" | "PATCH" | "PUT", path: string, body?: unknown): Promise<ActionResult<T>> {
  try {
    const response = await fetch(`/api/platform/${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, status: response.status, message: errorMessage(data) };
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, status: 0, message: "Sin conexión. Revisa tu internet y prueba de nuevo." };
  }
}

const id = (value: string) => encodeURIComponent(value);

export interface RecordPaymentInput {
  reference: string;
  amount: string;
  months: number;
  method: "qr" | "transfer" | "cash" | "other";
  internal_note?: string | null;
  /** Fecha del pago (YYYY-MM-DD); se guarda al mediodía de Bolivia. */
  paid_on?: string;
}

export function recordPayment(storeId: string, { paid_on, ...input }: RecordPaymentInput) {
  const paid_at = paid_on ? `${paid_on}T12:00:00-04:00` : undefined;
  return call("POST", `stores/${id(storeId)}/payments`, { ...input, paid_at });
}

export const previewPayment = (storeId: string, months: number) =>
  call<PaymentPreview>("GET", `stores/${id(storeId)}/payment-preview?months=${months}`);

export const voidPayment = (paymentId: string, reason: string) => call("POST", `payments/${id(paymentId)}/void`, { reason });

export const extendGrace = (storeId: string, days: number, reason: string) =>
  call("POST", `stores/${id(storeId)}/grace`, { days, reason });

export const dismissRequest = (requestId: string, note: string) =>
  call("POST", `payment-requests/${id(requestId)}/dismiss`, { note });

export const blockStore = (storeId: string, reason: string, confirmName: string) =>
  call("POST", `stores/${id(storeId)}/block`, { reason, confirm_name: confirmName });

export const sendAccessLink = (storeId: string, email: string, reason: string) =>
  call("POST", `stores/${id(storeId)}/people/access-link`, { email, reason });

export const addTeamMember = (email: string, role: string, reason: string) =>
  call("POST", "team", { email, role, reason });

export const changeTeamRole = (userId: string, role: string, reason: string) =>
  call("PUT", `team/${id(userId)}`, { role, reason });

export const removeTeamMember = (userId: string, reason: string) => call("POST", `team/${id(userId)}/remove`, { reason });

export const setDueDate = (storeId: string, date: string, reason: string) =>
  call("POST", `stores/${id(storeId)}/due-date`, { date, reason });

export const unblockStore = (storeId: string, reason: string) => call("POST", `stores/${id(storeId)}/unblock`, { reason });

export interface UpdatePlanInput {
  monthly_price?: string;
  extra_branch_price?: string | null;
  branches_included?: number;
  branches_max?: number | null;
  is_public?: boolean;
  description?: string;
  features?: string[];
  keep_current_prices?: boolean;
  reason: string;
}

export const updatePlan = (code: string, input: UpdatePlanInput) =>
  call<{ changed: boolean; kept_stores: number }>("PUT", `plans/${id(code)}`, input);

export interface CreatePlanInput {
  name: string;
  monthly_price: string;
  extra_branch_price: string | null;
  description: string | null;
  features: string[];
  is_public: boolean;
  copy_from: string | null;
  reason: string;
}

export const createPlan = (input: CreatePlanInput) => call<{ code: string; name: string }>("POST", "plans", input);

export const retirePlan = (code: string, reason: string) => call("POST", `plans/${id(code)}/retire`, { reason });

export interface CreatePromotionInput {
  name: string;
  plan_code: string;
  monthly_price: string;
  starts_on: string;
  ends_on: string;
  store_ids: string[];
  reason: string;
}

export const createPromotion = (input: CreatePromotionInput) =>
  call<{ promotion: { id: string; name: string }; skipped_stores: string[] }>("POST", "promotions", input);

export const endPromotion = (promotionId: string, reason: string) =>
  call("POST", `promotions/${id(promotionId)}/end`, { reason });

export interface UpdateStorePlanInput {
  plan_code?: string;
  /** Un monto pone precio especial; null lo quita; sin la clave no se toca. */
  custom_price?: string | null;
  billing_exempt?: boolean;
  /** Fase 5b: cómo vale el cambio de plan (por defecto, desde el próximo período). */
  change_mode?: "next_period" | "prorated" | "trial";
  trial_days?: number;
  reason: string;
}

export const updateStorePlan = (storeId: string, input: UpdateStorePlanInput) =>
  call<{ changed: boolean; charge_amount: string | null; trial_features: string[]; trial_ends_at: string | null }>(
    "PATCH",
    `stores/${id(storeId)}/plan`,
    input,
  );

export const previewPlanChange = (storeId: string, planCode: string) =>
  call<PlanChangePreview>("GET", `stores/${id(storeId)}/plan-preview?plan_code=${id(planCode)}`);

export const quoteCharge = (storeId: string, input: { amount?: string; monthly_amount?: string }) => {
  const query = input.amount ? `amount=${id(input.amount)}` : `monthly_amount=${id(input.monthly_amount ?? "")}`;
  return call<{ amount: string; proration: Proration | null }>("GET", `stores/${id(storeId)}/charges/quote?${query}`);
};

export interface CreateChargeInput {
  concept: string;
  amount?: string;
  monthly_amount?: string;
  reason: string;
  idempotency_key: string;
}

export const createCharge = (storeId: string, input: CreateChargeInput) =>
  call<{ created: boolean; charge: StoreCharge }>("POST", `stores/${id(storeId)}/charges`, input);

export const voidCharge = (chargeId: string, reason: string) => call<StoreCharge>("POST", `charges/${id(chargeId)}/void`, { reason });

export interface SetStoreFeatureInput {
  /** on/off: a mano, gana sobre el plan. plan: vuelve a lo que diga su plan. */
  mode: "on" | "off" | "plan";
  limit_value?: number | null;
  /** ISO; sin fecha = sin fin. */
  expires_at?: string | null;
  reason: string;
  /** Fase 5d: cobrarla como complemento y, opcional, cobrar hoy los días que faltan. */
  charged?: boolean;
  prorate_now?: boolean;
}

export const setStoreFeature = (storeId: string, key: string, input: SetStoreFeatureInput) =>
  call<{ changed: boolean; charge_amount: string | null }>("PUT", `stores/${id(storeId)}/features/${id(key)}`, input);

/** A dónde van las fotos nuevas de la tienda; "default" vuelve al valor general. */
export const setStorePhotoProvider = (storeId: string, provider: PhotoProvider | "default", reason: string) =>
  call<StorePhotoProvider>("PUT", `stores/${id(storeId)}/photo-provider`, { provider, reason });

/** Fase 5d: precio al mes de una función como complemento; null la deja sin precio. */
export const setAddonPrice = (key: string, monthlyPrice: string | null, reason: string) =>
  call<{ changed: boolean }>("PUT", `features/${id(key)}/price`, { monthly_price: monthlyPrice, reason });

/** "70" → "70.00"; "70,5" → "70.50". Vacío si no es un monto. */
export function normalizeAmount(text: string): string {
  const match = /^\s*(\d{1,10})(?:[.,](\d{1,2}))?\s*$/.exec(text);
  if (!match) return "";
  return `${match[1]}.${(match[2] ?? "").padEnd(2, "0")}`;
}

/** El monto no es el esperado: aviso amarillo y nota obligatoria (PLAN §6.5). */
export function amountMismatch(amount: string, monthly: string | null, months: number, expected?: string | null): boolean {
  if (!amount) return false;
  // Con el monto de la API (mes por mes, con promociones) se compara contra ese.
  if (expected) return Math.abs(Number(amount) - Number(expected)) >= 0.01;
  if (!monthly) return false;
  return Math.abs(Number(amount) - Number(monthly) * months) >= 0.01;
}


// --- Fase 5c: solicitudes y altas de negocios ---

export const decideStoreRequest = (requestId: string, approve: boolean, note: string) =>
  call("POST", `store-requests/${id(requestId)}/decide`, { approve, note });

export const lookupAccountStores = (email: string) => call<AccountStore[]>("GET", `accounts/stores?email=${id(email)}`);

export interface CreateStoreInput {
  store_name: string;
  plan_code: string;
  request_id?: string;
  owner_email?: string;
  trial_days: number;
  pay_days?: number;
  custom_price?: string | null;
  reason: string;
  idempotency_key: string;
}

export const createStoreForAccount = (input: CreateStoreInput) =>
  call<{ already_applied: boolean; store_id: string; name: string; owner_email: string; subscription_status: string }>(
    "POST",
    "accounts/stores",
    input,
  );
