import type { UserRole } from "./roles";

export function isOwner(role: UserRole | undefined): boolean {
  return role === "owner";
}

/** Encargado (Fase 3c, solo con Multi-sucursal): lo de su sucursal, nada del negocio. */
export function isManager(role: UserRole | undefined): boolean {
  return role === "manager";
}

/** Dueño o Encargado: caja, stock, anular y reportes (de su sucursal, la API lo limita). */
function runsBranch(role: UserRole | undefined): boolean {
  return isOwner(role) || isManager(role);
}

const ROLE_TEXT: Record<string, string> = { owner: "Dueño", manager: "Encargado", cashier: "Cajero" };

/** "Dueño", "Encargado" o "Cajero". */
export function roleText(role: UserRole | undefined): string {
  return ROLE_TEXT[role ?? ""] ?? "Cajero";
}

export function canExport(role: UserRole | undefined): boolean {
  return runsBranch(role);
}

export function canVoidSale(role: UserRole | undefined): boolean {
  return runsBranch(role);
}

/** Permiso extra del cajero que da el dueño: anular sus propias ventas del día abierto. */
export const CASHIER_VOID_OWN = "sales.void_own";

/** Permiso extra del cajero (Fase 4b, con Multi-sucursal): recibir transferencias en su sucursal. */
export const CASHIER_TRANSFERS_RECEIVE = "transfers.receive";

/**
 * Si se muestra "Anular venta" para esta venta. La API dice `can_void` según quién mira
 * (el dueño cualquier completada; el cajero con permiso, solo las suyas del día abierto) y
 * se niega igual si alguien insiste; sin ese dato (API anterior), solo el dueño.
 */
export function canVoidThisSale(sale: { status: string; can_void?: boolean | null }, role: UserRole | undefined): boolean {
  if (sale.status !== "completed") return false;
  return sale.can_void ?? canVoidSale(role);
}

export function canManageSettings(role: UserRole | undefined): boolean {
  return isOwner(role);
}

export function canViewSettings(role: UserRole | undefined): boolean {
  return isOwner(role);
}

export function canManageProducts(role: UserRole | undefined): boolean {
  return isOwner(role);
}

export function canAdjustStock(role: UserRole | undefined): boolean {
  return runsBranch(role);
}

/** Cancelar una transferencia (Dueño o Encargado de la sucursal que envía; la API lo revisa). */
export function canCancelTransfer(role: UserRole | undefined): boolean {
  return runsBranch(role);
}

export function canDeleteProduct(role: UserRole | undefined): boolean {
  return isOwner(role);
}

export function canOpenCloseStore(role: UserRole | undefined): boolean {
  return runsBranch(role);
}

export function canViewStoreDayReports(role: UserRole | undefined): boolean {
  return runsBranch(role);
}

export function canViewCashMovements(role: UserRole | undefined): boolean {
  return runsBranch(role);
}
