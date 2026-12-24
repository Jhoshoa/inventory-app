import { apiRequest, type ApiResult } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import type { BranchList, BranchStock } from "./types";

export async function listBranches(): Promise<ApiResult<BranchList> | null> {
  const token = await getAuthToken();
  if (!token) return null;
  return apiRequest<BranchList>("/branches", { token });
}

/** Cuánto hay de un producto en cada sucursal activa (Fase 3d, solo el dueño). */
export async function getProductBranchStock(productId: string): Promise<BranchStock[] | null> {
  const token = await getAuthToken();
  if (!token) return null;
  const result = await apiRequest<{ items: BranchStock[] }>(`/branches/stock/${encodeURIComponent(productId)}`, { token });
  return result.ok ? result.data.items : null;
}
