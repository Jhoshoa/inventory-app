import { SYNC_PULL_ENTITIES, type SyncPullResponse, type SyncPushResponse, type SyncTransport } from "@inventory/core/sync";
import { ApiError } from "@/data/api/errors";

type Request = <T>(path: string, options: Record<string, unknown>) => Promise<T>;

const EPOCH = "1970-01-01T00:00:00.000Z";

/** `code` del cuerpo de error de la API (p. ej. branch_context_mismatch). */
function bodyCode(error: ApiError): string | null {
  const body = error.detail;
  if (body && typeof body === "object" && "code" in body) {
    const code = (body as { code: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

/**
 * La API para el motor de sync, con el cliente de la app (Bearer, renovación, versión).
 * El negocio viaja en cada llamada: si la sesión ya es de otro negocio, la API lo rechaza.
 * La sucursal: en la descarga, la de la sesión; en el envío, la de cada venta.
 */
export function createApiSyncTransport(request: Request): SyncTransport {
  return {
    async pull({ deviceId, since, storeId, branchId }) {
      try {
        const data = await request<SyncPullResponse>("/sync/pull", {
          method: "POST",
          body: { device_id: deviceId, since, entities: SYNC_PULL_ENTITIES },
          headers: { "X-Store-Id": storeId ?? null, "X-Branch-Id": branchId ?? null },
          // La primera descarga puede ser grande.
          timeoutMs: since === EPOCH ? 60000 : 20000,
        });
        return { ok: true, data };
      } catch {
        return { ok: false };
      }
    },

    async push({ deviceId, changes, storeId, branchId }) {
      try {
        const data = await request<SyncPushResponse>("/sync/push", {
          method: "POST",
          body: { device_id: deviceId, changes },
          headers: { "X-Store-Id": storeId ?? null, "X-Branch-Id": branchId ?? null },
          timeoutMs: 30000,
        });
        return { kind: "ok", data };
      } catch (error) {
        if (error instanceof ApiError && error.status > 0) return { kind: "http", status: error.status, code: bodyCode(error) };
        // Sin red, red lenta o cancelada: se reintenta después. Un "timeout" puede haber
        // llegado al servidor: reenviar no duplica (cada venta lleva su id).
        return { kind: "network" };
      }
    },
  };
}
