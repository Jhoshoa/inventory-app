import { groupSalesByDay, ONLINE_DEVICE_ID, presetRange, RANGE_PRESETS, type RangePreset } from "@inventory/core/sales/list";
import type { Sale, SaleStatusFilter } from "@inventory/core/sales/types";

// Lo que arma la pantalla de Ventas del celular (plan móvil M6.1): las reglas son del core.

export type QuickRange = Exclude<RangePreset, "custom">;

export type SalesRow = { kind: "day"; date: string; total: number; count: number } | { kind: "sale"; sale: Sale };

/** La lista plana para FlashList: el día con su total y debajo sus ventas. */
export function salesRows(sales: Sale[], timeZone: string): SalesRow[] {
  return groupSalesByDay(sales, timeZone).flatMap((group) => [
    { kind: "day" as const, date: group.date, total: group.total, count: group.sales.length },
    ...group.sales.map((sale) => ({ kind: "sale" as const, sale })),
  ]);
}

/** Los chips de rango que existen para la tienda ("Ayer" no, el primer día). */
export function quickRanges(today: string, firstBusinessDate: string | null) {
  return RANGE_PRESETS.flatMap((preset) => {
    const range = presetRange(preset.value, today, firstBusinessDate);
    return range ? [{ ...preset, range }] : [];
  });
}

export function rangeFor(preset: QuickRange, today: string, firstBusinessDate: string | null, status: SaleStatusFilter) {
  const range = presetRange(preset, today, firstBusinessDate) ?? { from_date: today, to_date: today };
  return { ...range, status };
}

/** "3 ventas" o "1 venta". */
export function salesCount(count: number) {
  return count === 1 ? "1 venta" : `${count} ventas`;
}

/** De dónde vino la venta. La web dice "sin conexión" para todo id que no sea
 * "web-pos", pero el celular siempre manda sus ventas por la cola (con su id),
 * estén o no en línea: así que acá se dice desde qué equipo se hizo. */
export function saleOriginLabel(deviceId: string | null | undefined, thisDevice: string | null) {
  if (!deviceId || deviceId === ONLINE_DEVICE_ID) return "En línea";
  if (thisDevice && deviceId === thisDevice) return "En este celular";
  return "En otro equipo";
}
