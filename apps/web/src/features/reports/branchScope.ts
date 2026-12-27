import { listBranches } from "@/features/branches/api";
import type { Session } from "@/lib/auth/session";
import { canSeeAllBranches } from "@inventory/core/reports/summary";
import type { ReportSearchParams } from "./types";

export interface ReportBranchScope {
  /** Se puede elegir "Todas las sucursales" (dueño, función, 2 o más activas). */
  canSeeAll: boolean;
  params: ReportSearchParams;
}

/**
 * Fase 3d: `?sucursal=todas` vale solo si el dueño puede verlas juntas; si no (otro rol,
 * sin la función, una sucursal), se ignora y queda la sucursal de la sesión, como siempre.
 * Para quien no es dueño ni siquiera se pide la lista.
 */
export async function reportBranchScope(session: Session, params: ReportSearchParams): Promise<ReportBranchScope> {
  if (session.role !== "owner" || session.branchesCount < 2) return { canSeeAll: false, params: { ...params, all: false } };
  const list = await listBranches().catch(() => null);
  const data = list?.ok ? list.data : null;
  const canSeeAll = canSeeAllBranches(session.role, data);
  return { canSeeAll, params: { ...params, all: canSeeAll && Boolean(params.all) } };
}
