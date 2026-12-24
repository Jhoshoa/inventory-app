import { apiRequest, type ApiResult } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import type { Transfer, TransferBox, TransferDestination, TransferList, TransferSummary } from "./types";

export const TRANSFERS_PAGE_SIZE = 20;

export async function listTransfers(box: TransferBox, offset = 0): Promise<ApiResult<TransferList> | null> {
  const token = await getAuthToken();
  if (!token) return null;
  const params = new URLSearchParams({ box, limit: String(TRANSFERS_PAGE_SIZE), offset: String(offset) });
  return apiRequest<TransferList>(`/stock-transfers?${params}`, { token });
}

export async function getTransfer(id: string): Promise<ApiResult<Transfer> | null> {
  const token = await getAuthToken();
  if (!token) return null;
  return apiRequest<Transfer>(`/stock-transfers/${encodeURIComponent(id)}`, { token });
}

/** null = no tiene permiso, la API no respondió o no hay sesión: no se muestra nada. */
export async function getTransferSummary(): Promise<TransferSummary | null> {
  const token = await getAuthToken();
  if (!token) return null;
  const result = await apiRequest<TransferSummary>("/stock-transfers/summary", { token, timeoutMs: 4000 });
  return result.ok ? result.data : null;
}

export async function listTransferDestinations(): Promise<ApiResult<{ items: TransferDestination[] }> | null> {
  const token = await getAuthToken();
  if (!token) return null;
  return apiRequest<{ items: TransferDestination[] }>("/stock-transfers/destinations", { token });
}
