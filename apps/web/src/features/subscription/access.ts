/**
 * Lo que la tienda puede hacer según su suscripción (docs/suscripcion/PLAN.md §4).
 * La API es la protección real (responde 402); esto solo avisa antes.
 */
export type AccessLevel = "full" | "read_only" | "archived";

export interface AccessState {
  level: AccessLevel;
  /** Solo el dueño paga; el cajero ve "pídele al dueño". */
  canPay: boolean;
  /** Desde cuándo la tienda está en consulta (ISO), si se sabe. */
  readOnlySince: string | null;
  /**
   * Por qué (AccessReason del backend). "deletion_requested": alguien pidió borrar la cuenta
   * (fase B2); el aviso no habla de pagar sino de cancelar el borrado.
   */
  reason: string;
}

export const FULL_ACCESS: AccessState = { level: "full", canPay: false, readOnlySince: null, reason: "ok" };

export const BILLING_PATH = "/dashboard/settings/billing";
/** Donde se cancela el pedido de borrar la cuenta (Mi perfil). */
export const DELETION_PATH = "/dashboard/settings/perfil#borrar-cuenta";

/** La tienda está en solo lectura porque alguien pidió borrar la cuenta, no por el pago. */
export function isDeletionRequested(access: Pick<AccessState, "level" | "reason">): boolean {
  return access.level !== "full" && access.reason === "deletion_requested";
}

export function canWrite(level: AccessLevel): boolean {
  return level === "full";
}

export function parseAccessLevel(value: unknown): AccessLevel {
  return value === "read_only" || value === "archived" ? value : "full";
}

/** Lo que devuelve GET /auth/me (solo los campos que usamos aquí). */
export interface MeAccessPayload {
  access_level?: string | null;
  can_pay?: boolean | null;
  read_only_since?: string | null;
  access_reason?: string | null;
  platform_role?: string | null;
  subscription_status?: string | null;
  days_until_trial_ends?: number | null;
  grace_days_remaining?: number | null;
  billing_exempt?: boolean | null;
}

/** Estado del cobro para el aviso del marco, al día (la cookie de sesión es del login). */
export interface SubscriptionNotice {
  status: string | null;
  daysUntilTrialEnds: number | null;
  graceDaysRemaining: number | null;
  billingExempt: boolean;
}

export function subscriptionFromMe(payload: MeAccessPayload): SubscriptionNotice {
  return {
    status: payload.subscription_status ?? null,
    daysUntilTrialEnds: payload.days_until_trial_ends ?? null,
    graceDaysRemaining: payload.grace_days_remaining ?? null,
    billingExempt: payload.billing_exempt === true,
  };
}

export function accessFromMe(payload: MeAccessPayload | null | undefined): AccessState {
  if (!payload) return FULL_ACCESS;
  return {
    level: parseAccessLevel(payload.access_level),
    canPay: payload.can_pay === true,
    readOnlySince: payload.read_only_since ?? null,
    reason: payload.access_reason ?? "ok",
  };
}

export function formatSinceDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("es-BO", { day: "2-digit", month: "2-digit", timeZone: "America/La_Paz" });
}
