import { forgetPagesOfThisStore } from "@/lib/offline/deviceData";
import { countUnsentSales, flushPendingSales, type UnsentSales } from "@/lib/offline/syncEngine";

/** Una tienda donde la persona trabaja hoy (GET /me/memberships, Fase 2). */
export interface StoreOption {
  store_id: string;
  store_name: string;
  role: string;
  last_used_at: string | null;
  /** Por qué no se puede abrir ahora (p. ej. bloqueada); null = se puede. */
  unavailable_reason: string | null;
}

export const OFFLINE_SWITCH_MESSAGE = "Necesitas internet para cambiar de tienda.";

function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export async function loadStoreOptions(): Promise<StoreOption[]> {
  const response = await fetch("/api/me/memberships", { cache: "no-store" });
  if (!response.ok) throw new Error("stores_unavailable");
  const body = (await response.json()) as { items?: StoreOption[] };
  return Array.isArray(body.items) ? body.items : [];
}

/**
 * Antes de cambiar: se intenta enviar lo pendiente de esta tienda (con internet) y se
 * cuenta lo que quede en el equipo. Lo que quede no se pierde: se envía cuando la persona
 * vuelve a esta tienda (cada tienda tiene su base sin conexión).
 */
export async function unsentBeforeSwitch(): Promise<UnsentSales> {
  if (!isOffline()) await flushPendingSales().catch(() => undefined);
  return countUnsentSales().catch(() => ({ pending: 0, conflicts: 0 }));
}

/** Cambia la tienda de la sesión y abre su Inicio con todo cargado de nuevo. */
export async function switchStore(storeId: string): Promise<{ ok: false; message: string } | { ok: true }> {
  if (isOffline()) return { ok: false, message: OFFLINE_SWITCH_MESSAGE };
  let response: Response;
  try {
    response = await fetch("/api/session/store", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ store_id: storeId }),
    });
  } catch {
    return { ok: false, message: "No se pudo conectar. Revisa tu internet e intenta de nuevo." };
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    return { ok: false, message: body.message || "No se pudo cambiar de tienda. Intenta de nuevo." };
  }
  await forgetPagesOfThisStore().catch(() => undefined);
  // Recarga completa: nada de la tienda anterior queda en la pantalla ni en memoria.
  window.location.assign("/dashboard");
  return { ok: true };
}

const sales = (n: number) => (n === 1 ? "1 venta" : `${n} ventas`);

export function unsentWarning(unsent: UnsentSales, storeName: string): string | null {
  const { pending, conflicts } = unsent;
  if (pending && conflicts) {
    return `Tienes ${sales(pending)} sin enviar y ${conflicts} por revisar en ${storeName}. Quedan guardadas en este equipo: las sin enviar se envían cuando vuelvas a ${storeName}.`;
  }
  if (pending) {
    return `Tienes ${sales(pending)} sin enviar en ${storeName}. Quedan guardadas en este equipo y se envían cuando vuelvas a ${storeName}.`;
  }
  if (conflicts) {
    return `Tienes ${sales(conflicts)} por revisar en ${storeName}. Quedan guardadas en este equipo; las verás cuando vuelvas a ${storeName}.`;
  }
  return null;
}
