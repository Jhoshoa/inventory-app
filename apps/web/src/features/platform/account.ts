import type { StoreCharge } from "./types";

// Cuenta de cobro (Fase 5b): textos que comparten la ficha del admin y sus pruebas.

export const CHARGE_STATUS: Record<StoreCharge["status"], { text: string; tone: "success" | "warning" | "muted" | "danger" }> = {
  paid: { text: "Pagado", tone: "success" },
  partial: { text: "Pagado en parte", tone: "warning" },
  pending: { text: "Por pagar", tone: "danger" },
  void: { text: "Anulado", tone: "muted" },
};

/** "+ Bs 10,00 a favor", "Debe Bs 20,32" o "Al día". */
export function balanceText(balance: string, format: (value: string) => string): { text: string; tone: "success" | "danger" | "muted" } {
  const value = Number(balance);
  if (value > 0) return { text: `${format(balance)} a favor`, tone: "success" };
  if (value < 0) return { text: `Debe ${format(String(-value))}`, tone: "danger" };
  return { text: "Al día", tone: "muted" };
}

/** Una clave por intento: si se toca dos veces "Crear cargo" no se crean dos. */
export function newChargeKey(): string {
  return `chg-${crypto.randomUUID()}`;
}
