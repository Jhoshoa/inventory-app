import { cashDifference } from "@inventory/core/cash";
import type { StoreFormat } from "@inventory/core/format";

/**
 * La fecha de la jornada ("2026-12-25") como texto largo. Se toma a mediodía UTC: a medianoche
 * caería el día anterior en las zonas al oeste de Greenwich (La Paz, Santiago).
 */
export function businessDateText(fmt: Pick<StoreFormat, "formatDateLong">, businessDate: string) {
  return fmt.formatDateLong(`${businessDate}T12:00:00Z`);
}

/** "Cuadra", "Falta Bs 10,30", "Sobra Bs 0,20"; null mientras lo contado no es un monto. */
export function differenceText(fmt: Pick<StoreFormat, "formatCurrency">, counted: string, expected: string | null | undefined, decimals: number) {
  const difference = cashDifference(counted, expected, decimals);
  if (!difference) return null;
  if (difference.kind === "even") return { text: "Cuadra", tone: "success" as const };
  return { text: `${difference.kind === "short" ? "Falta" : "Sobra"} ${fmt.formatCurrency(difference.amount)}`, tone: "warning" as const };
}

/** Diferencia ya guardada en un cierre ("-10.30") como texto. */
export function savedDifferenceText(fmt: Pick<StoreFormat, "formatCurrency">, amount: string | null | undefined) {
  if (amount === null || amount === undefined) return "Sin contar";
  const value = Number(amount);
  if (value === 0) return "Cuadró";
  return `${value < 0 ? "Faltó" : "Sobró"} ${fmt.formatCurrency(Math.abs(value))}`;
}
