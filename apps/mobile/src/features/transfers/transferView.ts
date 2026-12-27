import type { TransferTag } from "@inventory/core/transfers/format";
import type { TransferBox } from "@inventory/core/transfers/types";

type Tone = "neutral" | "success" | "warning" | "danger" | "brand";

/** Los colores de la web (Badge) con los tonos del teléfono. */
const TONES: Record<TransferTag["variant"], Tone> = {
  default: "neutral",
  success: "success",
  warning: "warning",
  danger: "danger",
  info: "brand",
};

export function tagTone(tag: TransferTag): Tone {
  return TONES[tag.variant];
}

export const BOXES: { key: TransferBox; label: string }[] = [
  { key: "incoming", label: "Por recibir" },
  { key: "outgoing", label: "Enviadas" },
  { key: "all", label: "Todas" },
];

/** Se abre en "Por recibir" si hay algo que llega; si no, en "Todas" (como la web). */
export function firstBox(summary: { incoming: number } | null | undefined): TransferBox {
  return summary && summary.incoming > 0 ? "incoming" : "all";
}

/** "Transferencias" en Más: qué dice debajo. */
export function summaryText(summary: { incoming: number; outgoing: number; drafts: number }): string {
  const parts: string[] = [];
  if (summary.incoming > 0) parts.push(`${summary.incoming} por recibir`);
  if (summary.outgoing > 0) parts.push(`${summary.outgoing} en camino`);
  if (summary.drafts > 0) parts.push(summary.drafts === 1 ? "1 borrador" : `${summary.drafts} borradores`);
  return parts.length > 0 ? parts.join(" · ") : "Enviar y recibir stock entre sucursales";
}

/** Una clave por formulario: dos toques en "Guardar" crean un solo borrador (client_key, 8 a 64). */
export function newClientKey(): string {
  const random = globalThis.crypto?.randomUUID?.();
  return random ?? `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.padEnd(16, "0");
}
