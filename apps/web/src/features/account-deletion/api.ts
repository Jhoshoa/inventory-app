import type { MyDeletion } from "@inventory/core/account";
import { apiRequest, type ApiResult } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import type { PlatformDeletionList, PlatformDeletionStatus } from "./types";

// Lecturas desde el servidor. Las acciones van desde el navegador (actions.ts).

async function get<T>(path: string): Promise<ApiResult<T>> {
  const token = await getAuthToken();
  return apiRequest<T>(path, { method: "GET", token: token ?? undefined });
}

/** Mi pedido de borrado y qué pasa con cada tienda (Mi perfil). */
export const getMyDeletion = () => get<MyDeletion>("/me/account-deletion");

/** Bandeja de Plataforma → Borrados. */
export const listAccountDeletions = (status: PlatformDeletionStatus | "all" = "pending") =>
  get<PlatformDeletionList>(`/platform/account-deletions?status=${status}`);
