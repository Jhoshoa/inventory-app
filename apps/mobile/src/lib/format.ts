import { storeFormat, type StoreFormat } from "@inventory/core/format";
import { useMemo } from "react";
import { useStoreLocale } from "@/session/sessionStore";

/** Montos, fechas y horas según el país del negocio (las mismas reglas que la web). */
export function useStoreFormat(): StoreFormat {
  const locale = useStoreLocale();
  return useMemo(() => storeFormat(locale), [locale]);
}

/** "Buen día" / "Buenas tardes" / "Buenas noches" con la hora del negocio. */
export function greeting(now: Date, timeZone: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone }).format(now));
  if (hour < 12) return "Buen día";
  if (hour < 19) return "Buenas tardes";
  return "Buenas noches";
}

/** "hace 3 min", para "Actualizado …". */
export function sinceText(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "nunca";
  const minutes = Math.round((now.getTime() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(minutes)) return "nunca";
  if (minutes < 1) return "recién";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${Math.round(hours / 24)} d`;
}

export const PAYMENT_LABELS: Record<string, string> = {
  efectivo: "Efectivo",
  cash: "Efectivo",
  qr: "QR",
  transferencia: "Transferencia",
  transfer: "Transferencia",
  tarjeta: "Tarjeta",
  card: "Tarjeta",
};

/** "America/La_Paz" → "La Paz". */
export function zoneCity(timeZone: string): string {
  return (timeZone.split("/").pop() ?? timeZone).replace(/_/g, " ");
}

/** "1 producto" / "3 productos". */
export function productsCount(count: number): string {
  return count === 1 ? "1 producto" : `${count} productos`;
}
