// Lógica de Inicio (tableros "A · Inicio"): periodos, comparación y saludo. La usan la web
// y la app. Las fechas son de la tienda, en su zona horaria (La Paz si no se pasa).

import { DEFAULT_TIMEZONE, localDateKey } from "../format/datetime";

export type HomePeriod = "today" | "7d" | "month";

export const HOME_PERIODS: Array<{ value: HomePeriod; label: string }> = [
  { value: "today", label: "Hoy" },
  { value: "7d", label: "7 días" },
  { value: "month", label: "Mes" },
];

export function parseHomePeriod(value: string | string[] | undefined): HomePeriod {
  const first = Array.isArray(value) ? value[0] : value;
  return first === "7d" || first === "month" ? first : "today";
}

export interface DateRange {
  from: string;
  to: string;
}

/** Fecha de hoy en la zona del negocio, "AAAA-MM-DD". */
export function storeToday(now: Date = new Date(), timeZone: string = DEFAULT_TIMEZONE) {
  return localDateKey(now, timeZone);
}

/** @deprecated usar `storeToday(now, timezone)`; queda para Bolivia. */
export function boliviaToday(now: Date = new Date()) {
  return storeToday(now);
}

function shift(iso: string, days: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function monthStart(iso: string) {
  return `${iso.slice(0, 7)}-01`;
}

/** Rango del periodo elegido, terminando hoy. */
export function periodRange(period: HomePeriod, today: string): DateRange {
  if (period === "7d") return { from: shift(today, -6), to: today };
  if (period === "month") return { from: monthStart(today), to: today };
  return { from: today, to: today };
}

/**
 * Con qué se compara: hoy contra el mismo día de la semana pasada; 7 días
 * contra los 7 anteriores; el mes contra los mismos días del mes anterior.
 */
export function comparisonRange(period: HomePeriod, today: string): DateRange & { label: string } {
  if (period === "7d") {
    return { from: shift(today, -13), to: shift(today, -7), label: "los 7 días anteriores" };
  }
  if (period === "month") {
    const start = new Date(`${monthStart(today)}T12:00:00Z`);
    start.setUTCMonth(start.getUTCMonth() - 1);
    const from = start.toISOString().slice(0, 10);
    const day = Number(today.slice(8, 10));
    const lastDayPrev = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    const to = `${from.slice(0, 7)}-${String(Math.min(day, lastDayPrev)).padStart(2, "0")}`;
    return { from, to, label: "el mes pasado" };
  }
  const weekday = new Intl.DateTimeFormat("es-BO", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${today}T12:00:00Z`),
  );
  return { from: shift(today, -7), to: shift(today, -7), label: `el ${weekday} pasado` };
}

/** "↑ 12%": null si no hay con qué comparar (el periodo anterior vendió 0). */
export function percentChange(current: string | number, previous: string | number) {
  const now = Number(current);
  const before = Number(previous);
  if (!Number.isFinite(now) || !Number.isFinite(before) || before <= 0) return null;
  const percent = Math.round(((now - before) / before) * 100);
  return { percent: Math.abs(percent), direction: percent > 0 ? "up" : percent < 0 ? "down" : "same" } as const;
}

/** "Buen día", "Buenas tardes" o "Buenas noches" según la hora del negocio. */
export function greeting(now: Date = new Date(), timeZone: string = DEFAULT_TIMEZONE) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone }).format(now));
  if (hour >= 5 && hour < 12) return "Buen día";
  if (hour >= 12 && hour < 19) return "Buenas tardes";
  return "Buenas noches";
}

/** "Martes 10 de noviembre". */
export function longDate(iso: string) {
  const text = new Intl.DateTimeFormat("es-BO", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${iso}T12:00:00Z`));
  const clean = text.replace(",", "");
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** "hace 25 min", "hace 2 h", "hace 3 días". */
export function timeAgo(iso: string, now: Date = new Date()) {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return "recién";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return `hace ${days} ${days === 1 ? "día" : "días"}`;
}

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  efectivo: "Efectivo",
  qr: "QR",
  transferencia: "Transferencia",
  tarjeta: "Tarjeta",
};

export function paymentMethodLabel(method: string | null | undefined) {
  if (!method) return "—";
  return PAYMENT_METHOD_LABELS[method] ?? method;
}

/** Lo que pide el Inicio a /dashboard/summary para cada periodo (7 días va por fechas). */
export function summaryQuery(period: HomePeriod, today: string): Record<string, string> {
  if (period === "7d") {
    const range = periodRange(period, today);
    return { from_date: range.from, to_date: range.to };
  }
  return { scope: period === "month" ? "month" : "today" };
}

export const HOME_SALES_LABEL: Record<HomePeriod, string> = {
  today: "Ventas de hoy",
  "7d": "Ventas de los últimos 7 días",
  month: "Ventas del mes",
};

/** "Coca Cola × 2, Pan": lo que se vendió, para la fila de Últimas ventas. */
export function saleProducts(sale: { items?: Array<{ product_name: string; quantity: number }> }) {
  const items = sale.items ?? [];
  if (items.length === 0) return "Venta";
  return items.map((item) => (item.quantity > 1 ? `${item.product_name} × ${item.quantity}` : item.product_name)).join(", ");
}

export type AttentionKey = "lotes" | "stock" | "pedidos" | "descuentos";

export interface AttentionItem {
  key: AttentionKey;
  title: string;
  detail: string;
  action: string;
  warn: boolean;
}

/** "Necesita atención" del Inicio: lotes por vencer, stock bajo, pedidos del catálogo y descuentos que terminan pronto. */
export function attentionItems(
  summary: {
    low_stock_count: number;
    low_stock_products?: Array<{ name: string }>;
    expiring_batches_count?: number;
    expired_batches_count?: number;
    expiry_alerts?: Array<{ product_name?: string | null; quantity_remaining: number | string }>;
    discounts_ending_count?: number;
    discounts_ending?: Array<{ name: string }>;
  },
  pending: { count: number; oldestAt: string | null } | null,
  now: Date = new Date(),
): AttentionItem[] {
  const items: AttentionItem[] = [];
  const expiring = summary.expiring_batches_count ?? 0;
  const expired = summary.expired_batches_count ?? 0;
  const firstAlert = summary.expiry_alerts?.[0];
  if (expiring + expired > 0) {
    items.push({
      key: "lotes",
      title: [expiring ? `${expiring} ${expiring === 1 ? "lote por vencer" : "lotes por vencer"}` : null, expired ? `${expired} ${expired === 1 ? "vencido" : "vencidos"}` : null]
        .filter(Boolean)
        .join(" · "),
      detail: firstAlert ? `${firstAlert.product_name ?? "Producto"} · ${firstAlert.quantity_remaining} u.` : "Revísalos antes de que se pierdan",
      action: "Revisar",
      warn: true,
    });
  }
  const lowStock = summary.low_stock_count;
  const lowNames = (summary.low_stock_products ?? []).map((product) => product.name);
  if (lowStock > 0) {
    items.push({
      key: "stock",
      title: `${lowStock} ${lowStock === 1 ? "producto con stock bajo" : "productos con stock bajo"}`,
      detail: lowNames.length > 2 ? `${lowNames.slice(0, 2).join(", ")} y ${lowStock - 2} más` : lowNames.join(" y ") || "Reponlos para no quedarte sin",
      action: "Reponer",
      warn: false,
    });
  }
  if (pending?.count) {
    items.push({
      key: "pedidos",
      title: `${pending.count} ${pending.count === 1 ? "pedido del catálogo" : "pedidos del catálogo"}`,
      detail: pending.oldestAt ? `El más antiguo ${timeAgo(pending.oldestAt, now)}` : "Sin responder",
      action: "Responder",
      warn: false,
    });
  }
  // Un descuento que termina en los próximos días: extenderlo o dejar que termine.
  const ending = summary.discounts_ending_count ?? 0;
  const endingNames = (summary.discounts_ending ?? []).map((product) => product.name);
  if (ending > 0) {
    items.push({
      key: "descuentos",
      title: `${ending} ${ending === 1 ? "descuento termina pronto" : "descuentos terminan pronto"}`,
      detail:
        endingNames.length > 2
          ? `${endingNames.slice(0, 2).join(", ")} y ${ending - 2} más`
          : endingNames.join(" y ") || "En los próximos 3 días",
      action: "Ver",
      warn: false,
    });
  }
  return items;
}
