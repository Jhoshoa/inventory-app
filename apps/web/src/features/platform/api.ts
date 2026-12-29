import { apiRequest, type ApiResult } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import type {
  StorePhotoProvider,
  CapabilityCatalog,
  FeatureCatalogItem,
  PaymentRequestItem,
  PlanItem,
  PlatformAuditEntry,
  PlatformMe,
  PlatformOverview,
  PlatformPaymentList,
  PlatformStoreDetail,
  StoreAccount,
  PlatformStoreRequest,
  PlatformStoreList,
  Promotion,
  StoreFeatures,
  StoreHistoryItem,
  StorePayment,
  StorePeople,
  TeamMember,
} from "./types";

// Lecturas del panel desde el servidor (páginas de /plataforma). Las acciones
// van desde el navegador por el proxy /api/platform/* (actions.ts).

async function get<T>(path: string): Promise<ApiResult<T>> {
  const token = await getAuthToken();
  return apiRequest<T>(path, { method: "GET", token: token ?? undefined });
}

function query(params: Record<string, string | number | boolean | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "" && value !== false) search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const getPlatformMe = () => get<PlatformMe>("/platform/me");
export const getPlatformOverview = () => get<PlatformOverview>("/platform/overview");

export function listPlatformStores(params: {
  q?: string;
  state?: string;
  requested?: boolean;
  plan?: string;
  feature?: string;
  inactive?: boolean;
  limit?: number;
  offset?: number;
}) {
  return get<PlatformStoreList>(`/platform/stores${query(params)}`);
}

export const getPlatformStore = (id: string) => get<PlatformStoreDetail>(`/platform/stores/${encodeURIComponent(id)}`);

export const getStoreAccount = (id: string) => get<StoreAccount>(`/platform/stores/${encodeURIComponent(id)}/account`);

export const listStoreRequests = (status: "open" | "approved" | "rejected" | "all" = "open") =>
  get<{ items: PlatformStoreRequest[]; open_count: number }>(`/platform/store-requests?status=${status}`);

export const getStorePeople = (id: string) => get<StorePeople>(`/platform/stores/${encodeURIComponent(id)}/people`);

export const listStorePayments = (id: string) =>
  get<{ items: StorePayment[] }>(`/platform/stores/${encodeURIComponent(id)}/payments`);

export const getStoreHistory = (id: string) =>
  get<{ items: StoreHistoryItem[] }>(`/platform/stores/${encodeURIComponent(id)}/history`);

export const listPaymentRequests = (status: "open" | "paid" | "dismissed" = "open") =>
  get<{ items: PaymentRequestItem[] }>(`/platform/payment-requests${query({ status })}`);

export function getPlatformAudit(params: {
  store_id?: string;
  actor_id?: string;
  action?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}) {
  return get<{ items: PlatformAuditEntry[] }>(`/platform/audit${query(params)}`);
}

export const getAuditActors = () => get<{ id: string; email: string }[]>("/platform/audit/actors");

export const listPlans = () => get<{ items: PlanItem[] }>("/platform/plans");

/** Fechas YYYY-MM-DD de Bolivia, ambas incluidas. Sin fechas: el mes en curso. */
export const listPlatformPayments = (params: { from?: string; to?: string }) =>
  get<PlatformPaymentList>(`/platform/payments${query(params)}`);

export const listFeatures = () => get<{ items: FeatureCatalogItem[] }>("/platform/features");

export const getStoreFeatures = (storeId: string) =>
  get<StoreFeatures>(`/platform/stores/${encodeURIComponent(storeId)}/features`);

export const getStorePhotoProvider = (storeId: string) =>
  get<StorePhotoProvider>(`/platform/stores/${encodeURIComponent(storeId)}/photo-provider`);

export const listTeam = () => get<{ items: TeamMember[] }>("/platform/team");

export const listCapabilities = () => get<CapabilityCatalog>("/platform/capabilities");

export const listPromotions = () => get<{ items: Promotion[] }>("/platform/promotions");
