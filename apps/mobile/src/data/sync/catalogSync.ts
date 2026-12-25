import { create } from "zustand";
import { api, ApiError } from "@/data/api";
import { openCatalog, type Scope } from "@/data/db/database";
import type { PullProductChange } from "@/data/db/catalogRepository";
import { getDeviceId } from "@/session/secureStorage";

const EPOCH = "1970-01-01T00:00:00.000Z";

interface PullResponse {
  changes: PullProductChange[];
  server_time: string;
}

interface CatalogSyncState {
  status: "idle" | "syncing" | "error";
  error: string | null;
  /** Cambia cada vez que el catálogo local cambió: las pantallas vuelven a leer. */
  version: number;
  lastSyncedAt: string | null;
}

export const useCatalogSync = create<CatalogSyncState>(() => ({ status: "idle", error: null, version: 0, lastSyncedAt: null }));

let inFlight: Promise<boolean> | null = null;

/**
 * Baja del servidor solo lo que cambió desde la última vez y lo guarda en SQLite.
 * Una sola descarga a la vez: si ya hay una, se espera esa.
 */
export function pullCatalog(scope: Scope): Promise<boolean> {
  if (!inFlight) {
    inFlight = pullOnce(scope).finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function pullOnce(scope: Scope): Promise<boolean> {
  useCatalogSync.setState({ status: "syncing", error: null });
  try {
    const repo = await openCatalog(scope);
    const since = (await repo.lastPulledAt()) ?? EPOCH;
    const data = await api.request<PullResponse>("/sync/pull", {
      method: "POST",
      body: { device_id: await getDeviceId(), since },
      // La primera descarga puede ser grande.
      timeoutMs: since === EPOCH ? 60000 : 20000,
    });
    const updated = await repo.applyPull(data.changes, data.server_time, since === EPOCH);
    const lastSyncedAt = await repo.lastSyncedAt();
    useCatalogSync.setState((state) => ({
      status: "idle",
      error: null,
      lastSyncedAt,
      version: updated > 0 || since === EPOCH ? state.version + 1 : state.version,
    }));
    return true;
  } catch (error) {
    const message = error instanceof ApiError ? error.message : "No se pudo actualizar el catálogo.";
    useCatalogSync.setState({ status: "error", error: message });
    return false;
  }
}

/** Al entrar o cambiar de tienda: lo que dice la base local, antes de la red. */
export async function loadCatalogState(scope: Scope): Promise<void> {
  const repo = await openCatalog(scope);
  useCatalogSync.setState((state) => ({ lastSyncedAt: null, error: null, status: "idle", version: state.version + 1 }));
  useCatalogSync.setState({ lastSyncedAt: await repo.lastSyncedAt() });
}
