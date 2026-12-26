import { createSyncEngine, type PendingSale, type QueueSaleInput, type SyncScope } from "@inventory/core/sync";
import * as Crypto from "expo-crypto";
import { create } from "zustand";
import { api } from "@/data/api";
import { openSyncStore } from "@/data/db/database";
import { getDeviceId, peekDeviceId } from "@/session/secureStorage";
import { sessionScope, useSession } from "@/session/sessionStore";
import { createApiSyncTransport } from "./apiSyncTransport";

/** Fecha de la última descarga buena (para "actualizado hace 3 min"). */
export const LAST_SYNCED_AT_KEY = "last_synced_at";

export interface SyncStatusState {
  status: "idle" | "syncing" | "error";
  error: string | null;
  /** Cambia cada vez que el catálogo local cambió: las pantallas vuelven a leer. */
  version: number;
  lastSyncedAt: string | null;
  /** Ventas guardadas en el teléfono que todavía no llegan al servidor. */
  pending: number;
  /** Ventas que el servidor no aceptó: hay que revisarlas (reintentar o descartar). */
  conflicts: number;
}

export const useSyncStatus = create<SyncStatusState>(() => ({
  status: "idle",
  error: null,
  version: 0,
  lastSyncedAt: null,
  pending: 0,
  conflicts: 0,
}));

/** Negocio, persona y sucursal de la sesión (la venta queda a nombre de quien la hizo). */
export function currentSyncScope(): SyncScope | null {
  const user = useSession.getState().user;
  if (!user?.store_id) return null;
  return { storeId: user.store_id, userId: user.id, branchId: user.branch_id ?? null };
}

/**
 * El motor del core (plan móvil M3) con SQLite y el cliente de la app. La base se abre en
 * cada operación con la sesión de ese momento y queda fija hasta que termina.
 * No se exporta: todo pasa por las funciones de abajo, que cargan antes el id del equipo.
 */
const engine = createSyncEngine({
  storage: {
    open: async () => {
      const scope = sessionScope(useSession.getState().user);
      if (!scope) throw new Error("Sin sesión");
      return openSyncStore(scope);
    },
  },
  transport: createApiSyncTransport(api.request),
  getScope: currentSyncScope,
  getDeviceId: () => {
    const id = peekDeviceId();
    // Nunca pasa: cada función de abajo espera getDeviceId() antes de usar el motor.
    if (!id) throw new Error("Falta el id del equipo");
    return id;
  },
  newId: () => Crypto.randomUUID(),
});

async function currentStore() {
  const scope = sessionScope(useSession.getState().user);
  return scope ? openSyncStore(scope) : null;
}

/** Cuenta lo que falta enviar y lo que hay que revisar. */
export async function refreshUnsent(): Promise<void> {
  if (!currentSyncScope()) return;
  try {
    const { pending, conflicts } = await engine.countUnsentSales();
    const store = await currentStore();
    const rejected = store ? await store.countSalesWithStatus("rejected") : 0;
    useSyncStatus.setState({ pending, conflicts: conflicts + rejected });
  } catch {
    // La base no se pudo abrir (p. ej. se está cerrando la sesión): se cuenta la próxima vez.
  }
}

let inFlight: Promise<boolean> | null = null;

/**
 * Envía las ventas pendientes y después baja lo que cambió del catálogo (una vez a la vez).
 * Devuelve si la descarga salió bien.
 */
export function syncNow(): Promise<boolean> {
  if (!inFlight) {
    inFlight = syncOnce().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function syncOnce(): Promise<boolean> {
  if (!currentSyncScope()) return false;
  useSyncStatus.setState({ status: "syncing", error: null });
  try {
    await getDeviceId();
    await engine.flushPendingSales();
    const store = await currentStore();
    const firstTime = store ? (await store.getMeta("lastPulledAt")) === null : false;
    const pulled = await engine.pullCatalog();
    if (!pulled.ok) {
      useSyncStatus.setState({ status: "error", error: "No se pudo actualizar el catálogo." });
      return false;
    }
    const now = new Date().toISOString();
    await store?.setMeta(LAST_SYNCED_AT_KEY, now);
    useSyncStatus.setState((state) => ({
      status: "idle",
      error: null,
      lastSyncedAt: now,
      version: pulled.updated > 0 || firstTime ? state.version + 1 : state.version,
    }));
    return true;
  } catch {
    useSyncStatus.setState({ status: "error", error: "No se pudo actualizar el catálogo." });
    return false;
  } finally {
    await refreshUnsent();
  }
}

/** Al entrar o cambiar de tienda: lo que dice la base local, antes de la red. */
export async function loadLocalState(): Promise<void> {
  useSyncStatus.setState((state) => ({ lastSyncedAt: null, error: null, status: "idle", pending: 0, conflicts: 0, version: state.version + 1 }));
  const store = await currentStore();
  if (!store) return;
  useSyncStatus.setState({ lastSyncedAt: await store.getMeta(LAST_SYNCED_AT_KEY) });
  await refreshUnsent();
}

/** El catálogo local cambió (p. ej. una venta descontó stock): las pantallas vuelven a leer. */
export function catalogChanged(): void {
  useSyncStatus.setState((state) => ({ version: state.version + 1 }));
}

/** Guarda la venta en el teléfono y descuenta el stock local (en un solo paso). */
export async function queueSale(input: QueueSaleInput): Promise<PendingSale> {
  const sale = await engine.queueSale(input);
  catalogChanged();
  await refreshUnsent();
  return sale;
}

/** Envía las ventas pendientes ahora (sin bajar el catálogo). */
export async function flushNow(): Promise<void> {
  await getDeviceId();
  try {
    await engine.flushPendingSales();
  } finally {
    await refreshUnsent();
  }
}

export async function getSale(id: string): Promise<PendingSale | undefined> {
  return (await currentStore())?.getSale(id);
}

export async function listSalesToReview(): Promise<PendingSale[]> {
  return currentSyncScope() ? engine.listConflictedSales() : [];
}

export async function retrySale(id: string): Promise<void> {
  await getDeviceId();
  try {
    await engine.retryPendingSale(id);
  } finally {
    await refreshUnsent();
  }
}

/** Descarta una venta que el servidor no aceptó y devuelve su stock al catálogo local. */
export async function discardSale(id: string): Promise<void> {
  await engine.discardPendingSale(id);
  catalogChanged();
  await refreshUnsent();
}
