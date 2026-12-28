// Reportes › Movimientos (plan móvil F5): filtros y rango en la zona de la tienda.

/** Filtros de Movimientos de stock (los mismos que la web). */
export const STOCK_MOVEMENT_FILTERS = [
  { value: "all", label: "Todos" },
  { value: "sale", label: "Venta" },
  { value: "sale_void", label: "Anulación" },
  { value: "manual_adjustment", label: "Ajuste manual" },
  { value: "import", label: "Importación" },
] as const;

/** Filtros de Movimientos de caja (los mismos que la web). */
export const CASH_MOVEMENT_FILTERS = [
  { value: "all", label: "Todos" },
  { value: "cash_in", label: "Entradas" },
  { value: "expense", label: "Gastos" },
  { value: "cash_out", label: "Salidas" },
  { value: "withdrawal", label: "Retiros" },
  { value: "deposit", label: "Depósitos" },
] as const;

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** Minutos que la zona está adelantada (+) o atrasada (−) respecto de UTC en ese instante. */
export function zoneOffsetMinutes(instant: Date, timeZone: string): number {
  let formatter = offsetFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    offsetFormatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(instant).map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

/** El instante UTC en que empieza ese día (AAAA-MM-DD) en la zona. */
function dayStart(dateKey: string, timeZone: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  const midnightUtc = Date.UTC(year, month - 1, day);
  const first = midnightUtc - zoneOffsetMinutes(new Date(midnightUtc), timeZone) * 60_000;
  // Segunda pasada por si ese día cambia el horario de verano.
  return midnightUtc - zoneOffsetMinutes(new Date(first), timeZone) * 60_000;
}

/**
 * Desde el inicio de `from` hasta el último milisegundo de `to`, en la zona de la tienda (para
 * /stock-movements, que recibe instantes). La web fija −04:00; acá vale para cualquier país.
 */
export function dayRangeIso(from: string, to: string, timeZone: string): { from: string; to: string } {
  const [year, month, day] = to.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  return { from: new Date(dayStart(from, timeZone)).toISOString(), to: new Date(dayStart(next, timeZone) - 1).toISOString() };
}

/** "ventas-2026-12-01-al-2026-12-28.csv" (o "productos.csv", sin fechas). */
export function exportFilename(kind: "products" | "sales" | "stock-movements" | "cash-movements", from?: string, to?: string): string {
  const name = { products: "productos", sales: "ventas", "stock-movements": "movimientos-de-stock", "cash-movements": "movimientos-de-caja" }[kind];
  if (kind === "products" || !from || !to) return `${name}.csv`;
  return from === to ? `${name}-${from}.csv` : `${name}-${from}-al-${to}.csv`;
}
