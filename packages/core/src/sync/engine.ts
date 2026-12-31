import type { ProductLocationSummary } from "../products/locations";
import { computeEffectivePrice } from "../pos/pricing";
import type { SyncEngineDeps, SyncStore } from "./ports";
import { SYNC_PUSH_BATCH } from "./types";
import type {
  CatalogProduct,
  FlushResult,
  PendingSale,
  PendingSaleStatus,
  QueueSaleInput,
  SyncChangePayload,
  UnsentSales,
} from "./types";

// Motor de sincronización sin conexión (plan móvil C3). Lo usan la web (Dexie + proxy) y el
// móvil (SQLite + cliente HTTP): la lógica vive acá y cada app solo pone sus adaptadores.

export const LAST_PULLED_AT_KEY = "lastPulledAt";
const EPOCH = "1970-01-01T00:00:00.000Z";

/** La API dice que la sucursal ya no es de quien envía (o se desactivó). */
export const BRANCH_GONE_MESSAGE =
  "Esta venta es de una sucursal donde ya no puedes vender. Pídele al dueño que la revise.";

/** Lo que ve quien vende mientras la venta espera en el servidor. */
/** Ventas guardadas cuyo stock el servidor todavía no descontó (ver `reservedUnits`). */
const UNREGISTERED: PendingSaleStatus[] = ["pending", "conflict", "rejected", "held"];

export const HELD_SALE_MESSAGE = "Se registrará cuando se renueve el plan";

export interface SyncEngine {
  /** Trae los cambios del catálogo desde la última descarga (una a la vez). */
  pullCatalog(): Promise<{ ok: boolean; updated: number }>;
  /** Descarga completa la primera vez en un equipo (o si el catálogo está vacío). */
  seedCatalogIfEmpty(): Promise<void>;
  /** Guarda la venta y descuenta el stock local, en un solo paso. */
  queueSale(input: QueueSaleInput): Promise<PendingSale>;
  /** Envía las ventas pendientes (y reenvía las en espera), una vez a la vez. */
  flushPendingSales(): Promise<FlushResult>;
  runFullSync(): Promise<void>;
  countUnsentSales(): Promise<UnsentSales>;
  listConflictedSales(): Promise<PendingSale[]>;
  retryPendingSale(saleId: string): Promise<void>;
  /** Descarta una venta por revisar y devuelve su stock al catálogo local. */
  discardPendingSale(saleId: string): Promise<void>;
}

export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
  const now = deps.now ?? (() => new Date());

  // Una sola descarga y un solo envío a la vez por motor: en la web el marco y Vender los
  // pedían juntos al volver internet (en paralelo, uno marcaba la venta como enviada y el
  // otro la devolvía a "pendiente").
  let pullInFlight: Promise<{ ok: boolean; updated: number }> | null = null;
  let flushInFlight: Promise<FlushResult> | null = null;

  function pullCatalog() {
    if (!pullInFlight) {
      pullInFlight = pullCatalogOnce().finally(() => {
        pullInFlight = null;
      });
    }
    return pullInFlight;
  }

  async function pullCatalogOnce(): Promise<{ ok: boolean; updated: number }> {
    const store = await deps.storage.open();
    const since = (await store.getMeta(LAST_PULLED_AT_KEY)) ?? EPOCH;
    const scope = deps.getScope();
    const outcome = await deps.transport.pull({
      deviceId: deps.getDeviceId(),
      since,
      storeId: scope?.storeId,
      branchId: scope?.branchId,
    });
    if (!outcome.ok) return { ok: false, updated: 0 };

    const { changes, server_time } = outcome.data;
    let updated = 0;
    await store.transaction(async (tx) => {
      const reserved = reservedUnits(await tx.salesWithStatus(UNREGISTERED));
      for (const change of changes) {
        if (change.entity !== "product") continue;
        updated += 1;
        if (change.operation === "delete") {
          await tx.deleteProducts([change.entity_id]);
          continue;
        }
        const product = catalogProductFrom(change.payload, change.server_updated_at);
        // El servidor no conoce las ventas que este equipo aún no le registró: su stock
        // se sigue descontando acá (si no, se vendería de más y al descartar una venta
        // rechazada su stock se sumaría dos veces).
        const held = reserved.get(product.id) ?? 0;
        await tx.putProduct({ ...product, server_stock: product.stock, stock: Math.max(0, product.stock - held) });
      }
      if (since === EPOCH) {
        // La descarga completa trae todo el catálogo del negocio: lo que no vino no es de
        // este negocio (p. ej. el catálogo copiado de la base vieja del equipo).
        const fromServer = new Set(changes.filter((change) => change.entity === "product").map((change) => change.entity_id));
        const stale = (await tx.productIds()).filter((id) => !fromServer.has(id));
        if (stale.length > 0) await tx.deleteProducts(stale);
      }
      await tx.setMeta(LAST_PULLED_AT_KEY, server_time);
    });
    return { ok: true, updated };
  }

  /**
   * Unidades por producto de las ventas guardadas que el servidor todavía no descontó:
   * por enviar, rechazadas o en conflicto (aún se pueden reintentar o descartar) y en
   * espera. Las que se están enviando no cuentan: el servidor puede haberlas aplicado ya
   * y descontarlas otra vez dejaría stock de menos sin forma de corregirse.
   * Síncrona a propósito: dentro de una transacción de Dexie solo se esperan sus promesas.
   */
  function reservedUnits(sales: PendingSale[]) {
    const storeId = deps.getScope()?.storeId;
    const reserved = new Map<string, number>();
    for (const sale of sales) {
      if (sale.storeId && storeId && sale.storeId !== storeId) continue;
      for (const item of sale.items) reserved.set(item.product_id, (reserved.get(item.product_id) ?? 0) + item.quantity);
    }
    return reserved;
  }

  async function seedCatalogIfEmpty() {
    const store = await deps.storage.open();
    if ((await store.countProducts()) > 0) return;
    if ((await store.getMeta(LAST_PULLED_AT_KEY)) !== null) return;
    await pullCatalog();
  }

  async function queueSale(input: QueueSaleInput): Promise<PendingSale> {
    const store = await deps.storage.open();
    const scope = deps.getScope();
    const sale: PendingSale = {
      id: deps.newId(),
      items: input.items,
      payment_method: input.paymentMethod,
      customer_name: input.customerName,
      discount_type: input.discountType,
      discount_value: input.discountValue,
      discount_source_override: input.discountSourceOverride,
      totalEstimate: input.totalEstimate,
      createdAt: now().toISOString(),
      status: "pending",
      errorMessage: null,
      storeId: scope?.storeId,
      userId: scope?.userId,
      branchId: scope?.branchId ?? undefined,
    };
    await store.transaction(async (tx) => {
      await tx.addSale(sale);
      for (const item of input.items) {
        const product = await tx.getProduct(item.product_id);
        if (product) await tx.setProductStock(item.product_id, Math.max(0, product.stock - item.quantity));
      }
    });
    return sale;
  }

  function flushPendingSales() {
    if (!flushInFlight) {
      flushInFlight = flushPendingSalesOnce().finally(() => {
        flushInFlight = null;
      });
    }
    return flushInFlight;
  }

  async function flushPendingSalesOnce(): Promise<FlushResult> {
    const store = await deps.storage.open();
    // Solo las de este negocio (la base ya es por negocio; es una defensa más).
    const storeId = deps.getScope()?.storeId;
    const ofThisStore = (sale: PendingSale) => !sale.storeId || sale.storeId === storeId;
    const pending = (await store.salesWithStatus(["pending"])).filter(ofThisStore);
    // Las ventas en espera se reenvían con cada envío: así el equipo se entera cuando el
    // servidor ya las aplicó. Reenviarlas no las duplica.
    const held = (await store.salesWithStatus(["held"])).filter(ofThisStore);
    if (pending.length === 0 && held.length === 0) return { synced: 0, conflicts: 0, held: 0 };

    await store.updateSales(
      pending.map((sale) => sale.id),
      { status: "syncing" },
    );

    // Un envío por sucursal (Fase 1d): la sucursal sale de cada venta, no de la sesión.
    const groups = new Map<string, PendingSale[]>();
    for (const sale of [...pending, ...held]) {
      const key = sale.branchId ?? "";
      groups.set(key, [...(groups.get(key) ?? []), sale]);
    }

    const total: FlushResult = { synced: 0, conflicts: 0, held: 0 };
    for (const [branchId, sales] of groups) {
      // En lotes: un equipo que estuvo días sin internet no manda cientos de ventas juntas.
      for (let start = 0; start < sales.length; start += SYNC_PUSH_BATCH) {
        const result = await pushGroup(store, sales.slice(start, start + SYNC_PUSH_BATCH), branchId || null);
        total.synced += result.synced;
        total.conflicts += result.conflicts;
        total.held += result.held;
      }
    }
    return total;
  }

  async function pushGroup(store: SyncStore, sales: PendingSale[], branchId: string | null): Promise<FlushResult> {
    const sendingIds = sales.filter((sale) => sale.status !== "held").map((sale) => sale.id);
    const backToPending = () => store.updateSales(sendingIds, { status: "pending" });

    const outcome = await deps.transport.push({
      deviceId: deps.getDeviceId(),
      storeId: deps.getScope()?.storeId,
      branchId,
      changes: sales.map(saleChange),
    });

    if (outcome.kind === "network") {
      await backToPending();
      return { synced: 0, conflicts: 0, held: 0 };
    }
    if (outcome.kind === "http") {
      // La sucursal de estas ventas ya no es de quien envía: quedan "por revisar" (nunca se
      // borran) en vez de reintentarse para siempre. Cualquier otro error: se reintenta.
      if (outcome.status === 409 && branchId && outcome.code === "branch_context_mismatch") {
        await store.updateSales(sendingIds, { status: "conflict", errorMessage: BRANCH_GONE_MESSAGE });
        return { synced: 0, conflicts: sendingIds.length, held: 0 };
      }
      await backToPending();
      return { synced: 0, conflicts: 0, held: 0 };
    }

    const result: FlushResult = { synced: 0, conflicts: 0, held: 0 };
    for (const change of outcome.data.results) {
      if (change.status === "held") {
        await store.updateSales([change.client_change_id], { status: "held", errorMessage: HELD_SALE_MESSAGE });
        result.held += 1;
      } else if ((change.status === "accepted" || change.status === "duplicate") && !change.error) {
        await store.updateSales([change.client_change_id], { status: "synced", errorMessage: null });
        result.synced += 1;
      } else {
        // Un "duplicate" con error es un cambio que el servidor ya registró como fallido:
        // no se marca enviado (eso perdía la venta sin aviso).
        await store.updateSales([change.client_change_id], {
          status: change.status === "conflict" || change.error?.code === "conflict" ? "conflict" : "rejected",
          errorMessage: change.error?.detail ?? "No se pudo sincronizar la venta",
        });
        result.conflicts += 1;
      }
    }
    return result;
  }

  async function runFullSync() {
    await flushPendingSales();
    await pullCatalog();
  }

  async function countUnsentSales(): Promise<UnsentSales> {
    if (!deps.getScope()?.storeId) return { pending: 0, conflicts: 0 };
    const store = await deps.storage.open();
    const [pending, syncing, conflicts] = await Promise.all([
      store.countSalesWithStatus("pending"),
      store.countSalesWithStatus("syncing"),
      store.countSalesWithStatus("conflict"),
    ]);
    return { pending: pending + syncing, conflicts };
  }

  async function listConflictedSales() {
    const store = await deps.storage.open();
    const sales = await store.salesWithStatus(["conflict", "rejected"]);
    return sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async function retryPendingSale(saleId: string) {
    const store = await deps.storage.open();
    await store.updateSales([saleId], { status: "pending", errorMessage: null });
    await flushPendingSales();
  }

  async function discardPendingSale(saleId: string) {
    const store = await deps.storage.open();
    await store.transaction(async (tx) => {
      const sale = await tx.getSale(saleId);
      // Una venta en espera ya está guardada en el servidor y se registrará al renovar:
      // descartarla acá solo desordenaría el stock local.
      if (!sale || sale.status === "held") return;
      // Nunca se creó en el servidor: se devuelve el stock que se descontó al guardarla,
      // sin pasar de lo que informó el servidor menos las otras ventas sin registrar (si
      // el servidor quedó por debajo de lo reservado, el piso en 0 perdió la diferencia).
      await tx.deleteSale(saleId);
      const reserved = reservedUnits(await tx.salesWithStatus(UNREGISTERED));
      for (const item of sale.items) {
        const product = await tx.getProduct(item.product_id);
        if (!product) continue;
        let stock = product.stock + item.quantity;
        if (typeof product.server_stock === "number") {
          stock = Math.min(stock, Math.max(0, product.server_stock - (reserved.get(item.product_id) ?? 0)));
        }
        await tx.setProductStock(item.product_id, stock);
      }
    });
  }

  return {
    pullCatalog,
    seedCatalogIfEmpty,
    queueSale,
    flushPendingSales,
    runFullSync,
    countUnsentSales,
    listConflictedSales,
    retryPendingSale,
    discardPendingSale,
  };
}

/** La venta como cambio de /sync/push. */
export function saleChange(sale: PendingSale): SyncChangePayload {
  return {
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
  };
}

/** Producto de /sync/pull → producto del catálogo guardado. */
export function catalogProductFrom(payload: Record<string, unknown>, serverUpdatedAt: string): CatalogProduct {
  const product = payload as {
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
    sku?: string | null;
    category?: string | null;
    min_stock?: number | null;
    photo_url?: string | null;
  };
  return {
    id: product.id,
    name: product.name,
    price: product.price,
    stock: product.stock,
    unit: product.unit,
    qr_code: product.qr_code ?? null,
    discount_type: product.discount_type ?? null,
    discount_value: product.discount_value ?? "0",
    discount_ends_at: product.discount_ends_at ?? null,
    effective_price: computeEffectivePrice(
      product.price,
      product.discount_type ?? null,
      product.discount_value ?? "0",
      product.discount_ends_at ?? null,
    ),
    locations: parseLocations(product.locations),
    sku: product.sku || null,
    category: product.category || null,
    min_stock: Number.isFinite(Number(product.min_stock)) ? Math.trunc(Number(product.min_stock)) : 0,
    photo_url: product.photo_url || null,
    deleted: false,
    serverUpdatedAt,
  };
}

/** Solo lo que Vender muestra; un payload raro no rompe el sync. */
export function parseLocations(value: unknown): ProductLocationSummary[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const { label, kind } = item as { label?: unknown; kind?: unknown };
    if (typeof label !== "string" || !label) return [];
    return [{ label, kind: kind === "storage" ? "storage" : "display" } as const];
  });
}
