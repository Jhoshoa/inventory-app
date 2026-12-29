import type { UserRole } from "../auth/roles";
import { businessDateKey, shiftDate } from "../sales/list";
import type { ReportRangePreset, SalesByBranch, SalesReport } from "./types";

// Reglas del reporte de ventas que comparten la web y el celular: rangos, comparación con
// el período anterior, ticket promedio, textos y repartos (cómo te pagaron, por sucursal).

/** La API no acepta rangos de más de 90 días. */
export const MAX_REPORT_RANGE_DAYS = 90;

/** null si el rango sirve; si no, el mensaje para mostrar ("Fechas" en la web y el celular). */
export function validateReportRange(from: string, to: string) {
  if (!from || !to) return "Elige las dos fechas.";
  if (from > to) return "\"Desde\" no puede ser posterior a \"Hasta\".";
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  if (days > MAX_REPORT_RANGE_DAYS) return `El rango máximo es ${MAX_REPORT_RANGE_DAYS} días.`;
  return null;
}

/** Chips del rango (tablero P08): Hoy · 7 días · Mes. */
export const RANGE_CHIPS: { value: Exclude<ReportRangePreset, "custom" | "30d">; label: string }[] = [
  { value: "today", label: "Hoy" },
  { value: "7d", label: "7 días" },
  { value: "month", label: "Mes" },
];

/** Desde y hasta de un chip, con el día de hoy en la zona de la tienda. */
export function datesForReportRange(range: ReportRangePreset, now = new Date(), timeZone?: string) {
  const preset = range === "custom" ? "month" : range;
  const to = businessDateKey(now, timeZone);
  if (preset === "today") return { from: to, to };
  if (preset === "month") return { from: `${to.slice(0, 8)}01`, to };
  return { from: shiftDate(to, preset === "7d" ? -6 : -29), to };
}

/** El mismo largo justo antes: 04–10/11 → 28/10–03/11 (para "↑ 6% vs. semana anterior"). */
export function previousRange(from: string, to: string) {
  const days = daysBetween(from, to) + 1;
  return { from: shiftDate(from, -days), to: shiftDate(from, -1) };
}

export function comparisonLabel(from: string, to: string) {
  const days = daysBetween(from, to) + 1;
  if (days === 1) return "vs. el día anterior";
  if (days === 7) return "vs. semana anterior";
  return `vs. los ${days} días anteriores`;
}

/** Cambio en %, redondeado; null si antes no hubo ventas (no se puede comparar). */
export function percentChange(current: number, previous: number) {
  if (!(previous > 0)) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/**
 * Se compara solo si la tienda ya vendía todo el período anterior; si no, el "antes" sale
 * en cero o recortado y el porcentaje engaña.
 */
export function canCompare(report: Pick<SalesReport, "first_business_date">, from: string, to: string) {
  const previous = previousRange(from, to);
  return !report.first_business_date || previous.from >= report.first_business_date;
}

export function salesComparison(current: string, previous: string, from: string, to: string) {
  const percent = percentChange(Number(current), Number(previous));
  return percent === null ? null : { percent, label: comparisonLabel(from, to) };
}

export function buildSalesReportApiQuery(params: { from: string; to: string; all?: boolean }) {
  const query = new URLSearchParams();
  query.set("from_date", params.from);
  query.set("to_date", params.to);
  if (params.all) query.set("branch", "all");
  return query.toString();
}

export function averageTicket(totalSales: string, salesCount: number) {
  if (salesCount <= 0) return "0";
  return (Number(totalSales) / salesCount).toFixed(2);
}

/** "Vendiste hoy", "Vendiste el 05/11", "Vendiste del 04 al 10/11". */
export function soldLabel(from: string, to: string, today: string) {
  if (from === to) return from === today ? "Vendiste hoy" : `Vendiste el ${dayMonth(from)}`;
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  return `Vendiste del ${sameMonth ? from.slice(8, 10) : dayMonth(from)} al ${dayMonth(to)}`;
}

/** "Tu tienda abrió el …": la API recortó el inicio del rango al primer día (E14). */
export function firstDayNote(requestedFrom: string, actualFrom: string | null | undefined) {
  if (!actualFrom || actualFrom.slice(0, 10) <= requestedFrom) return null;
  const [year, month, day] = actualFrom.slice(0, 10).split("-");
  return `Tu tienda abrió el ${day}/${month}/${year}; el reporte empieza ese día.`;
}

/** Cómo te pagaron: sin los medios en cero, de mayor a menor, con su parte del total. */
export function paymentShares(report: Pick<SalesReport, "total_sales" | "by_payment_method">) {
  const total = Number(report.total_sales);
  return report.by_payment_method
    .filter((method) => Number(method.total) > 0)
    .sort((a, b) => Number(b.total) - Number(a.total))
    .map((method) => ({ ...method, share: share(Number(method.total), total) }));
}

/** Cuánto vendió cada sucursal, con su parte del total (en el orden de la API: Principal primero). */
export function branchShares(branches: SalesByBranch[], totalSales: string) {
  const total = Number(totalSales);
  return branches.map((branch) => ({ ...branch, share: share(Number(branch.total_sales), total) }));
}

/**
 * "Todas las sucursales" (Fase 3d): solo el dueño, con Reportes consolidados en su plan y
 * 2 o más sucursales activas. Si no, el reporte es de la sucursal de la sesión.
 */
export function canSeeAllBranches(
  role: UserRole | undefined,
  branches: { consolidated_reports?: boolean; items: { is_active?: boolean }[] } | null | undefined,
) {
  if (role !== "owner" || !branches?.consolidated_reports) return false;
  return branches.items.filter((branch) => branch.is_active !== false).length > 1;
}

export function salesCountText(count: number) {
  return count === 1 ? "1 venta" : `${count} ventas`;
}

function share(amount: number, total: number) {
  return total > 0 ? Math.round((amount / total) * 100) : 0;
}

function dayMonth(date: string) {
  const [, month, day] = date.slice(0, 10).split("-");
  return `${day}/${month}`;
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
