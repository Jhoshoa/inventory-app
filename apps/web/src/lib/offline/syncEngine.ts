import type { ProductLocationSummary } from "@/features/store-locations/types";
import { getDeviceId } from "./deviceId";
import { getOfflineScope, LAST_PULLED_AT_KEY, openOfflineDb, type OfflineProduct, type PendingSale } from "./db";
import { randomUuid } from "./uuid";

interface SyncChangePayload {
  client_change_id: string;
  entity: "product" | "sale" | "stock_movement";
  operation: "upsert" | "delete" | "create";
  entity_id: string;
  client_created_at: string;
  payload: Record<string, unknown>;
}

interface SyncChangeResult {
  client_change_id: string;
  entity: string;
  operation: string;
  entity_id: string;
  status: "accepted" | "duplicate" | "rejected" | "conflict" | "held";
  server_version: number | null;
  server_updated_at: string | null;
  error: { code: string; detail: string } | null;
}

interface SyncPushResponse {
  results: SyncChangeResult[];
  server_time: string;
}

interface SyncPullChange {
  entity: "product" | "sale" | "stock_movement";
  operation: "upsert" | "delete" | "create";
  entity_id: string;
  server_version: number | null;
  server_updated_at: string;
  payload: Record<string, unknown>;
}

interface SyncPullResponse {
  changes: SyncPullChange[];
  server_time: string;
}

const EPOCH = "1970-01-01T00:00:00.000Z";

/** El negocio de esta base viaja en cada envío y descarga: si la sesión ya es de otro
 * negocio (otra pestaña), la API lo rechaza en vez de mezclar datos. La sucursal (Fase 1d):
 * en la descarga, la de la sesión; en el envío, la de cada venta. */
function syncHeaders(branchId?: string | null): Record<string, string> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const storeId = getOfflineScope()?.storeId;
  if (storeId) headers["x-store-id"] = storeId;
  if (branchId) headers["x-branch-id"] = branchId;
  return headers;
}

/** La API dice que la sucursal ya no es de quien envía (o se desactivó). */
export const BRANCH_GONE_MESSAGE =
  "Esta venta es de una sucursal donde ya no puedes vender. Pídele al dueño que la revise.";

// Igual que el envío: una sola descarga a la vez en esta pestaña. El marco y Vender la
// pedían juntos al abrir la página (y la descarga repetía lo mismo).
let pullInFlight: Promise<{ ok: boolean; updated: number }> | null = null;

export function pullCatalog(): Promise<{ ok: boolean; updated: number }> {
  if (!pullInFlight) {
    pullInFlight = pullCatalogOnce().finally(() => {
      pullInFlight = null;
    });
  }
  return pullInFlight;
}

async function pullCatalogOnce(): Promise<{ ok: boolean; updated: number }> {
  const db = await openOfflineDb();
  const lastPulledRow = await db.meta.get(LAST_PULLED_AT_KEY);
  const since = lastPulledRow?.value ?? EPOCH;

  let response: Response;
  try {
    response = await fetch("/api/sync/pull", {
      method: "POST",
      headers: syncHeaders(getOfflineScope()?.branchId),
      body: JSON.stringify({ device_id: getDeviceId(), since }),
    });
  } catch {
    return { ok: false, updated: 0 };
  }
  if (!response.ok) return { ok: false, updated: 0 };

  const data = (await response.json()) as SyncPullResponse;
  let updated = 0;

  await db.transaction("rw", db.products, db.meta, async () => {
    for (const change of data.changes) {
      if (change.entity !== "product") continue;
      updated += 1;
      if (change.operation === "delete") {
        await db.products.delete(change.entity_id);
        continue;
      }
      const payload = change.payload as {
        id: string;
        name: string;
        price: string;
        stock: number;
        unit: string;
        qr_code: string | null;
        discount_type?: "percentage" | "fixed" | null;
        discount_value?: string;
        discount_ends_at?: string | null;
        locations?: unknown;
      };
      const record: OfflineProduct = {
        id: payload.id,
        name: payload.name,
        price: payload.price,
        stock: payload.stock,
        unit: payload.unit,
        qr_code: payload.qr_code ?? null,
        discount_type: payload.discount_type ?? null,
        discount_value: payload.discount_value ?? "0",
        discount_ends_at: payload.discount_ends_at ?? null,
        effective_price: computeEffectivePrice(
          payload.price,
          payload.discount_type ?? null,
          payload.discount_value ?? "0",
          payload.discount_ends_at ?? null,
        ),
        locations: parseLocations(payload.locations),
        deleted: false,
        serverUpdatedAt: change.server_updated_at,
      };
      await db.products.put(record);
    }
    if (since === EPOCH) {
      // La descarga completa trae todo el catálogo del negocio: lo que no vino no es de
      // este negocio (p. ej. el catálogo copiado de la base vieja del equipo).
      const fromServer = new Set(
        data.changes.filter((change) => change.entity === "product").map((change) => change.entity_id),
      );
      const stale = (await db.products.toCollection().primaryKeys()).filter((id) => !fromServer.has(id));
      if (stale.length > 0) await db.products.bulkDelete(stale);
    }
    await db.meta.put({ key: LAST_PULLED_AT_KEY, value: data.server_time });
  });

  return { ok: true, updated };
}

/** Descarga el catalogo completo una vez (sin filtro de "since"), para la
 * primera carga en un dispositivo nuevo o cuando el cache local esta vacio. */
export async function seedCatalogIfEmpty(): Promise<void> {
  const db = await openOfflineDb();
  const count = await db.products.count();
  if (count > 0) return;
  const existingMeta = await db.meta.get(LAST_PULLED_AT_KEY);
  if (existingMeta) return;
  await pullCatalog();
}

/** El descuento de producto deja de valer al llegar su fecha (igual que en la API). */
export function isDiscountExpired(discountEndsAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!discountEndsAt) return false;
  const endsAt = new Date(discountEndsAt).getTime();
  return Number.isFinite(endsAt) && endsAt <= now.getTime();
}

export function computeEffectivePrice(
  price: string,
  discountType: "percentage" | "fixed" | null,
  discountValue: string,
  discountEndsAt: string | null = null,
  now: Date = new Date(),
): string {
  const priceNum = Number(price);
  const valueNum = Number(discountValue);
  if (!discountType || Number.isNaN(priceNum) || Number.isNaN(valueNum)) return price;
  if (isDiscountExpired(discountEndsAt, now)) return price;
  const discount = discountType === "percentage" ? (priceNum * valueNum) / 100 : valueNum;
  const effective = Math.max(0, priceNum - Math.min(discount, priceNum));
  return effective.toFixed(2);
}

export interface QueueSaleInput {
  items: Array<{ product_id: string; product_name: string; quantity: number; unit_price: string }>;
  paymentMethod: string;
  customerName: string | null;
  discountType: "percentage" | "fixed" | null;
  discountValue: string;
  discountSourceOverride: string | null;
  totalEstimate: string;
}

export async function queueSale(input: QueueSaleInput): Promise<PendingSale> {
  const db = await openOfflineDb();
  const sale: PendingSale = {
    id: randomUuid(),
    items: input.items,
    payment_method: input.paymentMethod,
    customer_name: input.customerName,
    discount_type: input.discountType,
    discount_value: input.discountValue,
    discount_source_override: input.discountSourceOverride,
    totalEstimate: input.totalEstimate,
    createdAt: new Date().toISOString(),
    status: "pending",
    errorMessage: null,
    storeId: getOfflineScope()?.storeId,
    userId: getOfflineScope()?.userId,
    branchId: getOfflineScope()?.branchId ?? undefined,
  };

  await db.transaction("rw", db.pendingSales, db.products, async () => {
    await db.pendingSales.add(sale);
    for (const item of input.items) {
      const product = await db.products.get(item.product_id);
      if (product) {
        await db.products.update(item.product_id, {
          stock: Math.max(0, product.stock - item.quantity),
        });
      }
    }
  });

  return sale;
}

// Un solo envío a la vez en esta pestaña: el marco y Vender usan cada uno el hook de
// conexión y los dos sincronizan al volver internet. En paralelo, uno marcaba la venta
// como enviada y el otro la devolvía a "pendiente" (el servidor no la duplica, pero
// quedaba "enviando 1").
export interface FlushResult {
  synced: number;
  conflicts: number;
  held: number;
}

/** Lo que ve quien vende mientras la venta espera en el servidor. */
export const HELD_SALE_MESSAGE = "Se registrará cuando se renueve el plan";

let flushInFlight: Promise<FlushResult> | null = null;

export function flushPendingSales(): Promise<FlushResult> {
  if (!flushInFlight) {
    flushInFlight = flushPendingSalesOnce().finally(() => {
      flushInFlight = null;
    });
  }
  return flushInFlight;
}

async function flushPendingSalesOnce(): Promise<FlushResult> {
  const db = await openOfflineDb();
  // Solo las de este negocio (todas lo son: la base es por negocio; es una defensa más).
  const storeId = getOfflineScope()?.storeId;
  const ofThisStore = (sale: PendingSale) => !sale.storeId || sale.storeId === storeId;
  const pending = (await db.pendingSales.where("status").equals("pending").toArray()).filter(ofThisStore);
  // Las ventas en espera se reenvían con cada envío (no con el reintento de 30 s):
  // así el equipo se entera cuando el servidor ya las aplicó. Reenviarlas no
  // las duplica.
  const held = (await db.pendingSales.where("status").equals("held").toArray()).filter(ofThisStore);
  if (pending.length === 0 && held.length === 0) return { synced: 0, conflicts: 0, held: 0 };

  await db.pendingSales
    .where("id")
    .anyOf(pending.map((sale) => sale.id))
    .modify({ status: "syncing" });

  // Un envío por sucursal (Fase 1d): la sucursal sale de cada venta, no de la sesión.
  const groups = new Map<string, PendingSale[]>();
  for (const sale of [...pending, ...held]) {
    const key = sale.branchId ?? "";
    groups.set(key, [...(groups.get(key) ?? []), sale]);
  }

  const total: FlushResult = { synced: 0, conflicts: 0, held: 0 };
  for (const [branchId, sales] of groups) {
    const result = await pushGroup(db, sales, branchId || null);
    total.synced += result.synced;
    total.conflicts += result.conflicts;
    total.held += result.held;
  }
  return total;
}

type OfflineDb = Awaited<ReturnType<typeof openOfflineDb>>;

async function pushGroup(db: OfflineDb, sales: PendingSale[], branchId: string | null): Promise<FlushResult> {
  const sendingIds = sales.filter((sale) => sale.status !== "held").map((sale) => sale.id);
  const backToPending = () => db.pendingSales.where("id").anyOf(sendingIds).modify({ status: "pending" });

  const changes: SyncChangePayload[] = sales.map((sale) => ({
    client_change_id: sale.id,
    entity: "sale",
    operation: "create",
    entity_id: sale.id,
    client_created_at: sale.createdAt,
    payload: {
      payment_method: sale.payment_method,
      customer_name: sale.customer_name,
      items: sale.items.map((item) => ({ product_id: item.product_id, quantity: item.quantity })),
      created_at: sale.createdAt,
      discount_type: sale.discount_type,
      discount_value: sale.discount_value,
      discount_source_override: sale.discount_source_override,
      // Quién vendió en este equipo: si la envía otra persona (entró después), la venta
      // queda a nombre de quien la hizo y el servidor guarda quién la envió.
      sold_by_user_id: sale.userId ?? null,
    },
  }));

  let response: Response;
  try {
    response = await fetch("/api/sync/push", {
      method: "POST",
      headers: syncHeaders(branchId),
      body: JSON.stringify({ device_id: getDeviceId(), changes }),
    });
  } catch {
    await backToPending();
    return { synced: 0, conflicts: 0, held: 0 };
  }

  if (!response.ok) {
    // La sucursal de estas ventas ya no es de quien envía: quedan "por revisar" (nunca se
    // borran) en vez de reintentarse para siempre. Cualquier otro error: se reintenta.
    if (response.status === 409 && branchId && (await errorCode(response)) === "branch_context_mismatch") {
      await db.pendingSales
        .where("id")
        .anyOf(sendingIds)
        .modify({ status: "conflict", errorMessage: BRANCH_GONE_MESSAGE });
      return { synced: 0, conflicts: sendingIds.length, held: 0 };
    }
    await backToPending();
    return { synced: 0, conflicts: 0, held: 0 };
  }

  const data = (await response.json()) as SyncPushResponse;
  let synced = 0;
  let conflicts = 0;
  let heldCount = 0;

  for (const result of data.results) {
    if (result.status === "held") {
      await db.pendingSales.update(result.client_change_id, { status: "held", errorMessage: HELD_SALE_MESSAGE });
      heldCount += 1;
    } else if ((result.status === "accepted" || result.status === "duplicate") && !result.error) {
      await db.pendingSales.update(result.client_change_id, { status: "synced", errorMessage: null });
      synced += 1;
    } else {
      // Un "duplicate" con error es un cambio que el servidor ya registró como
      // fallido: no se marca enviado (eso perdía la venta sin aviso).
      await db.pendingSales.update(result.client_change_id, {
        status: result.status === "conflict" || result.error?.code === "conflict" ? "conflict" : "rejected",
        errorMessage: result.error?.detail ?? "No se pudo sincronizar la venta",
      });
      conflicts += 1;
    }
  }

  return { synced, conflicts, held: heldCount };
}

async function errorCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { code?: unknown };
    return typeof body.code === "string" ? body.code : null;
  } catch {
    return null;
  }
}

export async function runFullSync(): Promise<void> {
  await flushPendingSales();
  await pullCatalog();
}

export interface UnsentSales {
  /** Sin enviar todavía (esperan internet). */
  pending: number;
  /** Por revisar (la API no las aceptó). */
  conflicts: number;
}

/** Ventas de la tienda actual que siguen en este equipo (para avisar antes de cambiar). */
export async function countUnsentSales(): Promise<UnsentSales> {
  if (!getOfflineScope()?.storeId) return { pending: 0, conflicts: 0 };
  const db = await openOfflineDb();
  const [pending, syncing, conflicts] = await Promise.all([
    db.pendingSales.where("status").equals("pending").count(),
    db.pendingSales.where("status").equals("syncing").count(),
    db.pendingSales.where("status").equals("conflict").count(),
  ]);
  return { pending: pending + syncing, conflicts };
}

export async function listConflictedSales(): Promise<PendingSale[]> {
  const db = await openOfflineDb();
  const sales = await db.pendingSales.where("status").anyOf("conflict", "rejected").toArray();
  return sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function retryPendingSale(saleId: string): Promise<void> {
  const db = await openOfflineDb();
  await db.pendingSales.update(saleId, { status: "pending", errorMessage: null });
  await flushPendingSales();
}

/** Descarta una venta en conflicto/rechazada. Como nunca se creo en el
 * servidor, se revierte el descuento de stock local que se aplico de forma
 * optimista al encolarla (ver `queueSale`), para que el catalogo local no
 * quede mostrando menos stock del que realmente hay. */
export async function discardPendingSale(saleId: string): Promise<void> {
  const db = await openOfflineDb();
  await db.transaction("rw", db.pendingSales, db.products, async () => {
    const sale = await db.pendingSales.get(saleId);
    // Una venta en espera ya está guardada en el servidor y se registrará al
    // renovar: descartarla aquí solo desordenaría el stock local.
    if (!sale || sale.status === "held") return;
    for (const item of sale.items) {
      const product = await db.products.get(item.product_id);
      if (product) {
        await db.products.update(item.product_id, { stock: product.stock + item.quantity });
      }
    }
    await db.pendingSales.delete(saleId);
  });
}

/** Solo lo que el POS muestra; un payload raro no rompe el sync. */
function parseLocations(value: unknown): ProductLocationSummary[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const { label, kind } = item as { label?: unknown; kind?: unknown };
    if (typeof label !== "string" || !label) return [];
    return [{ label, kind: kind === "storage" ? "storage" : "display" } as const];
  });
}
