// Sucursales (Fase 3): tipos y textos que comparten la web y el móvil.

/** Una sucursal del negocio (GET /branches, Fase 3b). */
export interface Branch {
  id: string;
  name: string;
  is_primary: boolean;
  is_active: boolean;
  address: string | null;
  phone: string | null;
  created_at: string;
  /** Cómo va hoy: solo para el dueño. */
  today: { day_open: boolean; sales_total: string; sales_count: number; people: number } | null;
}

export interface BranchList {
  items: Branch[];
  /** La función Multi-sucursal de la tienda y su límite (null = sin tope). */
  multi_branch: { active: boolean; limit: number | null };
  can_manage: boolean;
  /** Fase 3c: se puede elegir el rol Encargado. */
  manager_role?: boolean;
  /** Fase 3d: el dueño puede ver Reportes de todas las sucursales juntas. */
  consolidated_reports?: boolean;
}

/** La sección Sucursales se ve con la función o si ya hay más de una (plan §9). */
export function showsBranches(list: BranchList | null): boolean {
  if (!list) return false;
  return list.multi_branch.active || list.items.length > 1;
}

/** Stock de un producto en una sucursal (Fase 3d). */
export interface BranchStock {
  branch_id: string;
  name: string;
  is_primary: boolean;
  quantity: number;
  min_stock: number;
  /** Fase 4b: lo que viene en camino a esta sucursal (transferencias enviadas). */
  in_transit?: number;
}

import { formatCurrency as bolivianCurrency } from "../format/currency";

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
