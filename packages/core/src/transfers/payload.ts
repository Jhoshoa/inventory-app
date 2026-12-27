import type { DifferenceReason, Transfer } from "./types";

// Lo que se manda a /stock-transfers, igual en la web y en el teléfono (plan móvil M5b).
// Los límites son los de la API (domain/entities/stock_transfer.py): la API se niega igual.

export const MAX_TRANSFER_LINES = 300;
export const MAX_TRANSFER_QUANTITY = 100_000;
export const TRANSFER_NOTE_MAX = 200;

export interface TransferLine {
  productId: string;
  quantity: number;
}

export interface ReceivedLine {
  productId: string;
  quantityReceived: number;
  reason: DifferenceReason | null;
}

/** Una fila del formulario: el producto, cuánto va y cuánto hay en la sucursal que envía. */
export interface TransferFormLine extends TransferLine {
  name: string;
  unit: string | null;
  /** Lo que hay en la sucursal que envía; null si no se sabe (borrador guardado antes). */
  stock: number | null;
}

/** Los productos que piden más de lo que hay en la sucursal que envía. */
export function shortLines<T extends Pick<TransferFormLine, "stock" | "quantity">>(lines: T[]): T[] {
  return lines.filter((line) => line.stock !== null && line.quantity > line.stock);
}

/** Entre 1 y el máximo de la API; lo que no es número queda en 1. */
export function clampTransferQuantity(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(MAX_TRANSFER_QUANTITY, Math.trunc(value)));
}

/**
 * Suma un producto a la lista: si ya está, una unidad más (y su stock al día); si no, una
 * fila nueva con 1. Con el máximo de filas no agrega nada.
 */
export function addTransferLine<T extends TransferFormLine>(lines: T[], product: Omit<T, "quantity">): T[] {
  const existing = lines.find((line) => line.productId === product.productId);
  if (existing) {
    return lines.map((line) =>
      line.productId === product.productId ? { ...line, stock: product.stock, quantity: clampTransferQuantity(line.quantity + 1) } : line,
    );
  }
  if (lines.length >= MAX_TRANSFER_LINES) return lines;
  return [...lines, { ...product, quantity: 1 } as T];
}

export function transferNote(value: string): string | null {
  const text = value.trim();
  return text ? text.slice(0, TRANSFER_NOTE_MAX) : null;
}

function itemsPayload(items: TransferLine[]) {
  return items.map((item) => ({ product_id: item.productId, quantity: item.quantity }));
}

/** POST /stock-transfers. `clientKey` evita un borrador repetido si se toca dos veces o se reintenta. */
export function createTransferPayload(input: { toBranchId: string; items: TransferLine[]; note: string; clientKey: string }) {
  return {
    to_branch_id: input.toBranchId,
    items: itemsPayload(input.items),
    note: transferNote(input.note),
    client_key: input.clientKey,
  };
}

/** PUT /stock-transfers/{id} (solo borradores; el destino no cambia). */
export function updateTransferPayload(input: { items: TransferLine[]; note: string }) {
  return { items: itemsPayload(input.items), note: transferNote(input.note) };
}

/** POST /stock-transfers/{id}/receive. Sin líneas: llegó todo. */
export function receiveTransferPayload(items: ReceivedLine[]) {
  return {
    items: items.map((item) => ({
      product_id: item.productId,
      quantity_received: item.quantityReceived,
      reason: item.reason,
    })),
  };
}

export interface TransferPermissions {
  /** Puede crear y enviar ahora (permiso y Multi-sucursal activa: `summary.can_send`). */
  canSend: boolean;
  /** Dueño o Encargado: cancelar no pide la función (lo que está en camino vuelve). */
  canCancel: boolean;
}

/**
 * Lo que se puede hacer con una transferencia desde la sucursal de la sesión (tableros
 * M6-C y M6-D): en la que envía, editar y enviar el borrador o cancelar mientras no llegue;
 * en la destino, recibir. La API vuelve a revisar todo (incluido el permiso de recibir).
 */
export function transferActions(
  transfer: Pick<Transfer, "status" | "from_branch_id" | "to_branch_id">,
  branchId: string | null,
  permissions: TransferPermissions,
) {
  const isOrigin = transfer.from_branch_id === branchId;
  const isDestination = transfer.to_branch_id === branchId;
  const open = transfer.status === "draft" || transfer.status === "sent";
  return {
    receive: transfer.status === "sent" && isDestination,
    send: transfer.status === "draft" && isOrigin && permissions.canSend,
    edit: transfer.status === "draft" && isOrigin && permissions.canSend,
    cancel: open && isOrigin && permissions.canCancel,
  };
}
