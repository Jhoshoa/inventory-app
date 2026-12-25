import { formatTimeShort, localDateKey } from "@/lib/format/datetime";
import type { DifferenceReason, Transfer, TransferStatus } from "./types";

export const STATUS_TEXT: Record<TransferStatus, string> = {
  draft: "Borrador",
  sent: "En camino",
  received: "Recibida",
  cancelled: "Cancelada",
};

export const REASON_TEXT: Record<DifferenceReason, string> = {
  missing: "Faltó",
  damaged: "Llegó dañado",
  other: "Otro",
};

export type TransferTag = { label: string; variant: "default" | "success" | "warning" | "danger" | "info" };

/**
 * La etiqueta de la lista según quién mira (tablero M6-A): "Por recibir" en la sucursal
 * destino, "En camino" en la que envió, "Con diferencia" si llegó menos.
 */
export function transferTag(transfer: Pick<Transfer, "status" | "missing" | "to_branch_id">, branchId: string | null): TransferTag {
  if (transfer.status === "sent") {
    return transfer.to_branch_id === branchId ? { label: "Por recibir", variant: "warning" } : { label: "En camino", variant: "info" };
  }
  if (transfer.status === "received" && transfer.missing > 0) return { label: "Con diferencia", variant: "danger" };
  if (transfer.status === "received") return { label: "Recibida", variant: "success" };
  return { label: STATUS_TEXT[transfer.status], variant: "default" };
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/** "3 productos · 25 u." */
export function transferSize(transfer: Pick<Transfer, "products" | "units">) {
  return `${plural(transfer.products, "producto", "productos")} · ${transfer.units} u.`;
}

// Hora del negocio (lib/format/datetime; La Paz si no se pasa): el servidor corre en UTC y
// el mismo texto tiene que salir igual en el servidor y en el navegador.

/** "Hoy 10:12", "Ayer 18:20", "10/11 14:03" en la hora del negocio. */
export function stepWhen(iso: string, now = new Date(), timeZone?: string) {
  const date = new Date(iso);
  const time = formatTimeShort(iso, timeZone);
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const dayKey = (value: Date) => localDateKey(value, timeZone);
  if (dayKey(date) === dayKey(now)) return `Hoy ${time}`;
  if (dayKey(date) === dayKey(yesterday)) return `Ayer ${time}`;
  const [, mm, dd] = dayKey(date).split("-");
  return `${dd}/${mm} ${time}`;
}

/** Lo último que pasó: "enviada hoy 10:12 por Juan", "recibida ayer con 1 faltante". */
export function transferLastStep(transfer: Transfer, now = new Date(), timeZone?: string) {
  const by = (step: { name: string | null }) => (step.name ? ` por ${step.name}` : "");
  if (transfer.status === "received" && transfer.received?.at) {
    const missing = transfer.missing > 0 ? ` con ${plural(transfer.missing, "faltante", "faltantes")}` : "";
    return `recibida ${stepWhen(transfer.received.at, now, timeZone).toLowerCase()}${missing}`;
  }
  if (transfer.status === "cancelled" && transfer.cancelled?.at) {
    return `cancelada ${stepWhen(transfer.cancelled.at, now, timeZone).toLowerCase()}${by(transfer.cancelled)}`;
  }
  if (transfer.status === "sent" && transfer.sent?.at) {
    return `enviada ${stepWhen(transfer.sent.at, now, timeZone).toLowerCase()}${by(transfer.sent)}`;
  }
  return `creada ${stepWhen(transfer.created_at, now, timeZone).toLowerCase()}${by(transfer.created)}`;
}

/**
 * Lo que se manda al confirmar la recepción: vacío si llegó todo; si no, cada producto
 * con lo que llegó y, si llegó menos, por qué. `null` si falta un motivo.
 */
export function receivedLines(
  items: Pick<NonNullable<Transfer["items"]>[number], "product_id" | "quantity">[],
  arrived: Record<string, number>,
  reasons: Record<string, DifferenceReason | undefined>,
) {
  const short = items.filter((item) => (arrived[item.product_id] ?? item.quantity) < item.quantity);
  if (short.some((item) => !reasons[item.product_id])) return null;
  if (short.length === 0) return [];
  return items.map((item) => {
    const quantityReceived = Math.max(0, Math.min(item.quantity, arrived[item.product_id] ?? item.quantity));
    return {
      productId: item.product_id,
      quantityReceived,
      reason: quantityReceived < item.quantity ? (reasons[item.product_id] ?? null) : null,
    };
  });
}
