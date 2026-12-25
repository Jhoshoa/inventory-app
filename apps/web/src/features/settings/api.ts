import { apiRequest } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import type { StoreLocaleSettings, StoreResponse } from "./types";

export async function getStore(): Promise<StoreResponse> {
  const token = await getAuthToken();
  const result = await apiRequest<StoreResponse>("/store", { token: token ?? undefined });
  if (!result.ok) throw result.error;
  return result.data;
}

/** Configuración → País y moneda (solo el dueño). */
export async function getStoreLocale(): Promise<StoreLocaleSettings> {
  const token = await getAuthToken();
  const result = await apiRequest<StoreLocaleSettings>("/store/locale", { token: token ?? undefined });
  if (!result.ok) throw result.error;
  return result.data;
}
