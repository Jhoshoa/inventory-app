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
