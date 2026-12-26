import type { PullOutcome, PushOutcome, SyncRequestContext, SyncTransport } from "./ports";
import type { SyncChangePayload, SyncChangeResult, SyncPullChange } from "./types";

type PushRequest = SyncRequestContext & { changes: SyncChangePayload[] };
type PullRequest = SyncRequestContext & { since: string };

/**
 * API de mentira para las pruebas del motor: responde lo que se le programa y guarda lo
 * que se le pidió. Por defecto acepta todas las ventas y no trae cambios.
 */
export function createFakeTransport() {
  const pushes: PushRequest[] = [];
  const pulls: PullRequest[] = [];
  let onPush: (request: PushRequest) => PushOutcome | Promise<PushOutcome> = (request) => accept(request);
  let onPull: (request: PullRequest) => PullOutcome | Promise<PullOutcome> = () => ({
    ok: true,
    data: { changes: [], server_time: "2026-12-25T12:00:00.000Z" },
  });

  const transport: SyncTransport = {
    async push(request) {
      pushes.push(JSON.parse(JSON.stringify(request)) as PushRequest);
      return onPush(request);
    },
    async pull(request) {
      pulls.push({ ...request });
      return onPull(request);
    },
  };

  return {
    transport,
    pushes,
    pulls,
    respondToPush(handler: typeof onPush) {
      onPush = handler;
    },
    respondToPull(handler: typeof onPull) {
      onPull = handler;
    },
  };
}

export function accept(request: PushRequest, status: SyncChangeResult["status"] = "accepted"): PushOutcome {
  return {
    kind: "ok",
    data: {
      server_time: "2026-12-25T12:00:00.000Z",
      results: request.changes.map((change) => result(change.client_change_id, status)),
    },
  };
}

export function result(
  id: string,
  status: SyncChangeResult["status"],
  error: SyncChangeResult["error"] = null,
): SyncChangeResult {
  return {
    client_change_id: id,
    entity: "sale",
    operation: "create",
    entity_id: id,
    status,
    server_version: null,
    server_updated_at: null,
    error,
  };
}

export function productChange(
  id: string,
  payload: Record<string, unknown> = {},
  operation: SyncPullChange["operation"] = "upsert",
): SyncPullChange {
  return {
    entity: "product",
    operation,
    entity_id: id,
    server_version: 1,
    server_updated_at: "2026-12-25T11:00:00.000Z",
    payload: { id, name: `Producto ${id}`, price: "10.00", stock: 5, unit: "unidad", qr_code: null, ...payload },
  };
}
