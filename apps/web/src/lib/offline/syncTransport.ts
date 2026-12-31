import { SYNC_PULL_ENTITIES, type SyncPullResponse, type SyncPushResponse, type SyncTransport } from "@inventory/core/sync";

/** El negocio viaja en cada envío y descarga: si la sesión ya es de otro negocio (otra
 * pestaña), la API lo rechaza en vez de mezclar datos. La sucursal (Fase 1d): en la
 * descarga, la de la sesión; en el envío, la de cada venta. */
function syncHeaders(storeId?: string, branchId?: string | null): Record<string, string> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (storeId) headers["x-store-id"] = storeId;
  if (branchId) headers["x-branch-id"] = branchId;
  return headers;
}

async function errorCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { code?: unknown };
    return typeof body.code === "string" ? body.code : null;
  } catch {
    return null;
  }
}

/** La API por el proxy de la web (`/api/sync/*`, con la sesión en la cookie). */
export const fetchSyncTransport: SyncTransport = {
  async pull({ deviceId, since, storeId, branchId }) {
    let response: Response;
    try {
      response = await fetch("/api/sync/pull", {
        method: "POST",
        headers: syncHeaders(storeId, branchId),
        body: JSON.stringify({ device_id: deviceId, since, entities: SYNC_PULL_ENTITIES }),
      });
    } catch {
      return { ok: false };
    }
    if (!response.ok) return { ok: false };
    return { ok: true, data: (await response.json()) as SyncPullResponse };
  },

  async push({ deviceId, changes, storeId, branchId }) {
    let response: Response;
    try {
      response = await fetch("/api/sync/push", {
        method: "POST",
        headers: syncHeaders(storeId, branchId),
        body: JSON.stringify({ device_id: deviceId, changes }),
      });
    } catch {
      return { kind: "network" };
    }
    if (!response.ok) return { kind: "http", status: response.status, code: await errorCode(response) };
    return { kind: "ok", data: (await response.json()) as SyncPushResponse };
  },
};
