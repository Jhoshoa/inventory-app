import { formatCurrency as bolivianCurrency } from "@/lib/format/currency";
import type { Branch, BranchList } from "./types";

/** "Caja abierta · Bs 1.240 hoy · 3 personas" (mockup M3). */
export function branchTodayText(branch: Branch, formatCurrency: (value: string | number) => string = bolivianCurrency): string {
  if (!branch.is_active) return "Desactivada";
  const today = branch.today;
  if (!today) return branch.address ?? "";
  const parts = [today.day_open ? "Caja abierta" : "Caja cerrada"];
  if (today.sales_count > 0) parts.push(`${formatCurrency(today.sales_total)} hoy`);
  parts.push(today.people === 1 ? "1 persona" : `${today.people} personas`);
  return parts.join(" · ");
}

/** "2 de 3 sucursales" o "2 sucursales" sin tope. */
export function branchUsageText(list: BranchList): string {
  const active = list.items.filter((branch) => branch.is_active).length;
  const { limit } = list.multi_branch;
  if (limit === null) return active === 1 ? "1 sucursal activa" : `${active} sucursales activas`;
  return `${active} de ${limit} sucursales`;
}

/** ¿Puede agregar otra ahora? (La API lo vuelve a revisar.) */
export function canAddBranch(list: BranchList): boolean {
  if (!list.can_manage || !list.multi_branch.active) return false;
  const { limit } = list.multi_branch;
  return limit === null || list.items.filter((branch) => branch.is_active).length < limit;
}

export const BRANCH_NAME_MAX = 100;
export const BRANCH_ADDRESS_MAX = 255;
export const BRANCH_PHONE_MAX = 20;
