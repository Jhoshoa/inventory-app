import type { PlatformStoreRequest } from "./types";

// Fase 5c: textos y reglas de la bandeja de solicitudes.

export const TRIAL_CHOICES = [0, 10, 15, 20, 30] as const;

const FEATURE_NAMES: Record<string, string> = {
  multi_branch: "Multi-sucursal",
  transfers: "Transferencias",
  branch_manager_role: "Rol encargado",
  consolidated_reports: "Reportes consolidados",
};

export function storeRequestTitle(r: Pick<PlatformStoreRequest, "kind" | "store_name" | "feature_key" | "branches_wanted">): string {
  if (r.kind === "new_store") return `Otro negocio: ${r.store_name ?? "—"}`;
  if (r.kind === "more_branches") return `${r.branches_wanted ?? 1} sucursal(es) más`;
  return `Función: ${FEATURE_NAMES[r.feature_key ?? ""] ?? r.feature_key ?? "—"}`;
}

/** Sugerencia de prueba: 0 si la cuenta ya tuvo una en otro negocio. */
export function suggestedTrial(accountStores: { had_trial: boolean }[]): number {
  return accountStores.some((s) => s.had_trial) ? 0 : 15;
}

/** Qué se cobra y cuándo, en una frase, antes de confirmar. */
export function startText(trialDays: number, payDays: number): string {
  if (trialDays > 0) return `Prueba gratis de ${trialDays} días; después se cobra el plan.`;
  return `Sin prueba: el primer mes vence hoy y tiene ${payDays} días para pagarlo; después pasa a solo consulta.`;
}

export function validDays(text: string, min: number, max: number): number | null {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}
