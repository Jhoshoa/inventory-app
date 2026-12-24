import type { UserRole } from "@/lib/auth/types";
import type { TransferSummary } from "./types";

// Sin dependencias de servidor: lo usan el menú (componente de cliente) y el marco.

/** Transferencias aparece en el menú con Multi-sucursal o si hay algo en camino o en borrador. */
export function showsTransfers(status: { transfers?: TransferSummary | null }): boolean {
  const transfers = status.transfers;
  if (!transfers) return false;
  return transfers.can_send || transfers.incoming + transfers.outgoing + transfers.drafts > 0;
}

/**
 * Si vale la pena preguntar por transferencias: un dueño con una sola sucursal no tiene
 * (así las tiendas de siempre no hacen una llamada más). El encargado y el cajero sí: el
 * encargado existe solo con Multi-sucursal, y el cajero puede tener permiso de recibir.
 */
export function asksTransfers(role: UserRole, branchesCount: number): boolean {
  return role !== "owner" || branchesCount > 1;
}
