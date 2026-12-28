import type { DeletionStoreImpact } from "@inventory/core/account";

// Respuestas de /api/v1/platform/account-deletions (backend: presentation/api/v1/account_deletion.py).

export type PlatformDeletionStatus = "pending" | "cancelled" | "rejected" | "completed";

export interface PlatformDeletion {
  id: string;
  user_id: string;
  /** Enmascarado una vez completado ("d***@dominio"). */
  user_email: string;
  requested_at: string;
  scheduled_for: string;
  source: string;
  reason: string | null;
  status: PlatformDeletionStatus;
  /** Ya pasaron los 30 días. */
  due: boolean;
  stores: DeletionStoreImpact[];
  deleted_store_count: number;
  cancelled_at: string | null;
  decided_by_email: string | null;
  decided_at: string | null;
  decision_note: string | null;
  exported_at: string | null;
  exported_by_email: string | null;
  completed_at: string | null;
  /** Cuándo se borró el acceso (Supabase). Null con el pedido completado = reintentar. */
  auth_deleted_at: string | null;
}

export interface PlatformDeletionList {
  items: PlatformDeletion[];
  pending_count: number;
}

export interface ExecuteResult {
  request: PlatformDeletion;
  deleted_stores: number;
  left_stores: number;
  auth_deleted: boolean;
}
