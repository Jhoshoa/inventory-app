// Pedir el borrado de la cuenta (fase B2, docs/mobile/PLAN.md §8). Lo mismo en la web y en la
// app: qué se borra, cuántos días quedan para cancelar y qué decir en cada estado.
// La regla de verdad está en el backend (domain/entities/account_deletion.py).

/** Días para cambiar de opinión (WAIT_DAYS en el backend). */
export const DELETION_WAIT_DAYS = 30;
/** Largo máximo del motivo (MAX_REASON en el backend). */
export const DELETION_REASON_MAX = 500;

export type DeletionStatus = "pending" | "cancelled" | "rejected" | "completed";
export type DeletionSource = "web" | "app";

/** GET /me/account-deletion → `request` / `last`. */
export interface DeletionRequest {
  id: string;
  requested_at: string;
  scheduled_for: string;
  source: string;
  reason: string | null;
  status: string;
  cancelled_at: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

/** Cada tienda donde trabaja la persona y qué le pasa. */
export interface DeletionStoreImpact {
  store_id: string;
  name: string;
  role: string;
  /** true: es la única dueña y la tienda se borra con todos sus datos. */
  deleted: boolean;
}

export interface MyDeletion {
  /** El pedido en curso (status "pending"), si hay. */
  request: DeletionRequest | null;
  /** El último rechazado, para mostrar por qué. */
  last: DeletionRequest | null;
  stores: DeletionStoreImpact[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Días enteros que faltan (redondeo hacia arriba: con 2 horas, falta "1 día"). Nunca negativo. */
export function deletionDaysLeft(scheduledFor: string, now: Date = new Date()): number {
  const at = new Date(scheduledFor).getTime();
  if (Number.isNaN(at)) return 0;
  return Math.max(0, Math.ceil((at - now.getTime()) / DAY_MS));
}

/** "Se borra en 12 días", "Se borra mañana"… o que ya puede borrarse (lo hace la plataforma). */
export function deletionCountdown(scheduledFor: string, now: Date = new Date()): string {
  const days = deletionDaysLeft(scheduledFor, now);
  if (days === 0) return "El plazo para cancelar terminó";
  if (days === 1) return "Queda 1 día para cancelar";
  return `Quedan ${days} días para cancelar`;
}

/** Tiendas que se borran y tiendas de las que solo sale la persona. */
export function deletionImpact(stores: DeletionStoreImpact[]): { deleted: DeletionStoreImpact[]; left: DeletionStoreImpact[] } {
  return { deleted: stores.filter((s) => s.deleted), left: stores.filter((s) => !s.deleted) };
}

/** Lo que pasa con cada tienda, en una línea. */
export function deletionStoreEffect(store: DeletionStoreImpact): string {
  if (store.deleted) return "Se borra con sus productos, ventas y caja";
  return store.role === "owner" ? "Sales tú; la sigue la otra dueña o dueño" : "Sales tú; las ventas quedan en la tienda";
}

/** El motivo que manda la persona: sin espacios de más, vacío = sin motivo. */
export function normalizeDeletionReason(text: string): string | null {
  const value = text.trim().replace(/\s+/g, " ").slice(0, DELETION_REASON_MAX);
  return value ? value : null;
}
