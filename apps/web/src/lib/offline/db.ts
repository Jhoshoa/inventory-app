import type { ProductLocationSummary } from "@/features/store-locations/types";
import Dexie, { type Table } from "dexie";

export interface OfflineProduct {
  id: string;
  name: string;
  price: string;
  stock: number;
  unit: string;
  qr_code: string | null;
  discount_type: "percentage" | "fixed" | null;
  discount_value: string;
  /** Hasta cuando vale el descuento (ISO). Los guardados antes no lo traen. */
  discount_ends_at?: string | null;
  effective_price: string;
  /** Llega con el sync; sin indice, asi que no cambia la version de Dexie. */
  locations?: ProductLocationSummary[];
  deleted: boolean;
  serverUpdatedAt: string;
}

/**
 * held: la tienda está en modo consulta y el servidor guardó la venta sin
 * aplicarla; se registra al renovar el plan. No se puede descartar.
 */
export type PendingSaleStatus = "pending" | "syncing" | "synced" | "conflict" | "rejected" | "held";

export interface PendingSaleItem {
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: string;
}

export interface PendingSale {
  id: string;
  items: PendingSaleItem[];
  payment_method: string;
  customer_name: string | null;
  discount_type: "percentage" | "fixed" | null;
  discount_value: string;
  discount_source_override: string | null;
  totalEstimate: string;
  createdAt: string;
  status: PendingSaleStatus;
  errorMessage: string | null;
  /** Negocio y persona de la venta (plan de sucursales §7). Las guardadas antes de la
   * Fase 0 los reciben al pasar a la base por negocio. */
  storeId?: string;
  userId?: string;
  /** Sucursal de la venta (Fase 1d): se envía a esa sucursal aunque después se entre con
   * otra. Sin ella (guardadas antes), la API usa la de siempre (la Principal). */
  branchId?: string;
}

export interface SyncMetaRow {
  key: string;
  value: string;
}

class OfflineDatabase extends Dexie {
  products!: Table<OfflineProduct, string>;
  pendingSales!: Table<PendingSale, string>;
  meta!: Table<SyncMetaRow, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      products: "id, name, qr_code, deleted",
      pendingSales: "id, status, createdAt",
      meta: "key",
    });
  }
}

export const LAST_PULLED_AT_KEY = "lastPulledAt";

/** La base de antes de la Fase 0: una sola por equipo, sin negocio ni persona. */
export const LEGACY_DB_NAME = "tiendastock-offline";

/** Negocio, sucursal y persona de la sesión: de quién son los datos sin conexión de esta
 * pestaña. Sin sucursal (sesión de antes de la 1d, hasta que se renueve), la base por
 * negocio, como antes. */
export interface OfflineScope {
  storeId: string;
  userId: string;
  branchId?: string | null;
}

let scope: OfflineScope | null = null;
const instances = new Map<string, OfflineDatabase>();
const ready = new Map<string, Promise<void>>();

const SAFE_ID = /^[0-9a-zA-Z-]{1,64}$/;

/** Una base por negocio y sucursal (Fase 1d); sin sucursal, la base por negocio (Fase 0). */
export function offlineDbName(storeId: string, branchId?: string | null): string {
  return branchId ? `tiendastock-${storeId}-${branchId}` : `tiendastock-${storeId}`;
}

/** Las bases de un negocio en este equipo: la de la Fase 0 y las de cada sucursal. */
export function isOfflineDbOfStore(name: string, storeId: string): boolean {
  return name === offlineDbName(storeId) || name.startsWith(`${offlineDbName(storeId)}-`);
}

/** La fija el marco de la app con la sesión, antes de que corra cualquier efecto. */
export function setOfflineScope(next: OfflineScope | null): void {
  if (next && (!SAFE_ID.test(next.storeId) || !SAFE_ID.test(next.userId))) {
    scope = null;
    return;
  }
  // Una sucursal rara no deja sin vender: se usa la base por negocio.
  if (next && next.branchId && !SAFE_ID.test(next.branchId)) {
    scope = { storeId: next.storeId, userId: next.userId, branchId: null };
    return;
  }
  scope = next;
}

export function getOfflineScope(): OfflineScope | null {
  return scope;
}

/** La base del negocio activo, sin esperar la migración (tests y uso interno). */
export function getOfflineDb(): OfflineDatabase {
  if (typeof window === "undefined") {
    throw new Error("La base de datos offline solo esta disponible en el navegador");
  }
  if (!scope) {
    throw new Error("No hay una tienda activa para los datos sin conexión");
  }
  const name = offlineDbName(scope.storeId, scope.branchId);
  let instance = instances.get(name);
  if (!instance) {
    instance = new OfflineDatabase(name);
    instances.set(name, instance);
  }
  return instance;
}

/**
 * La base del negocio activo, lista para usar: la primera vez en cada carga pasa a ella
 * lo de la base vieja (una vez) y devuelve a "pendiente" lo que quedó "enviando".
 * Si la preparación falla, la base se usa igual: nunca se deja de vender por esto.
 */
export async function openOfflineDb(): Promise<OfflineDatabase> {
  const db = getOfflineDb();
  const current = scope!;
  const name = db.name;
  let pending = ready.get(name);
  if (!pending) {
    pending = prepare(db, current).catch(() => {
      // Se vuelve a intentar en la próxima carga; la base vieja no se borró.
      ready.delete(name);
    });
    ready.set(name, pending);
  }
  await pending;
  return db;
}

async function prepare(db: OfflineDatabase, current: OfflineScope): Promise<void> {
  await migrateLegacyDb(db, current);
  if (current.branchId) await migrateStoreDb(db, current);
  // Una venta queda "enviando" si la página se cerró a mitad del envío: nunca se
  // reenviaba. Reenviarla no la duplica (el servidor reconoce su id).
  await db.pendingSales.where("status").equals("syncing").modify({ status: "pending" });
}

/**
 * Pasa la base vieja (una por equipo) a la del negocio de la sesión (plan §7).
 * - Las ventas sin enviar reciben el negocio y la persona de la sesión.
 * - El catálogo se copia solo si la base nueva está vacía, para poder vender sin
 *   internet; sin la marca de la última descarga, la próxima es completa y quita lo que
 *   no sea del negocio.
 * - La base vieja se borra solo si todas sus ventas están en la nueva.
 */
export async function migrateLegacyDb(db: OfflineDatabase, current: OfflineScope): Promise<number> {
  if (!(await Dexie.exists(LEGACY_DB_NAME))) return 0;
  const legacy = new OfflineDatabase(LEGACY_DB_NAME);
  let moved = 0;
  try {
    const sales = (await legacy.pendingSales.toArray()).filter((sale) => sale.status !== "synced");
    const products = await legacy.products.toArray();

    await db.transaction("rw", db.pendingSales, db.products, async () => {
      const existing = new Set((await db.pendingSales.bulkGet(sales.map((sale) => sale.id))).filter(Boolean).map((sale) => sale!.id));
      const toAdd = sales
        .filter((sale) => !existing.has(sale.id))
        .map((sale) => ({
          ...sale,
          status: sale.status === "syncing" ? ("pending" as const) : sale.status,
          storeId: sale.storeId ?? current.storeId,
          userId: sale.userId ?? current.userId,
        }));
      if (toAdd.length > 0) await db.pendingSales.bulkAdd(toAdd);
      moved = toAdd.length;
      if (products.length > 0 && (await db.products.count()) === 0) {
        await db.products.bulkPut(products);
      }
    });

    const copied = await db.pendingSales.bulkGet(sales.map((sale) => sale.id));
    if (copied.some((sale) => !sale)) {
      throw new Error("No se copiaron todas las ventas sin conexión");
    }
  } finally {
    legacy.close();
  }
  // Sin esperar: si otra pestaña con la versión anterior la tiene abierta, se borra al cerrarla.
  void Dexie.delete(LEGACY_DB_NAME).catch(() => undefined);
  return moved;
}

/**
 * Pasa la base por negocio (Fase 0) a la de la sucursal de la sesión (Fase 1d, plan §7).
 * - Las ventas sin enviar o por revisar se copian **tal cual**: sin sucursal, así la API
 *   las registra donde siempre (la Principal). No se adivina en el equipo.
 * - El catálogo se copia solo si la base nueva está vacía (para vender sin internet); sin la
 *   marca de la última descarga, la próxima es completa y trae el stock de la sucursal.
 * - Después se sacan de la base vieja las ventas copiadas (comprobadas una por una) y se
 *   borra solo si quedó sin ventas. Si una pestaña vieja guarda otra venta ahí en el medio,
 *   queda en la base vieja y se copia en la próxima carga. Se puede repetir sin duplicar.
 */
export async function migrateStoreDb(db: OfflineDatabase, current: OfflineScope): Promise<number> {
  const oldName = offlineDbName(current.storeId);
  if (oldName === db.name || !(await Dexie.exists(oldName))) return 0;
  const old = instances.get(oldName) ?? new OfflineDatabase(oldName);
  let moved = 0;
  let remaining = 1;
  try {
    const sales = (await old.pendingSales.toArray()).filter(isUnsent);
    const products = await old.products.toArray();

    await db.transaction("rw", db.pendingSales, db.products, async () => {
      const existing = new Set(
        (await db.pendingSales.bulkGet(sales.map((sale) => sale.id))).filter(Boolean).map((sale) => sale!.id),
      );
      const toAdd = sales
        .filter((sale) => !existing.has(sale.id))
        .map((sale) => ({
          ...sale,
          status: sale.status === "syncing" ? ("pending" as const) : sale.status,
          storeId: sale.storeId ?? current.storeId,
          userId: sale.userId ?? current.userId,
        }));
      if (toAdd.length > 0) await db.pendingSales.bulkAdd(toAdd);
      moved = toAdd.length;
      if (products.length > 0 && (await db.products.count()) === 0) {
        await db.products.bulkPut(products);
      }
    });

    const copied = await db.pendingSales.bulkGet(sales.map((sale) => sale.id));
    if (copied.some((sale) => !sale)) {
      throw new Error("No se copiaron todas las ventas sin conexión");
    }
    await old.transaction("rw", old.pendingSales, old.products, old.meta, async () => {
      await old.pendingSales.bulkDelete(sales.map((sale) => sale.id));
      await old.pendingSales.where("status").equals("synced").delete();
      await old.products.clear();
      await old.meta.clear();
      remaining = await old.pendingSales.count();
    });
  } finally {
    old.close();
    instances.delete(oldName);
    ready.delete(oldName);
  }
  if (remaining === 0) void Dexie.delete(oldName).catch(() => undefined);
  return moved;
}

/** Ventas que todavía son del equipo: sin enviar, enviándose o por revisar. Nunca se borran. */
function isUnsent(sale: PendingSale): boolean {
  return sale.status !== "synced";
}

/**
 * Borra de este equipo los datos de un negocio (al cerrar sesión o al entrar otra
 * persona): catálogo, marca de la última descarga y ventas ya enviadas. **Las ventas sin
 * enviar o por revisar se quedan** (perder una venta es peor); si no queda ninguna, se
 * borra la base entera. Devuelve cuántas ventas quedaron.
 */
export async function clearOfflineStoreData(dbName: string): Promise<number> {
  if (!dbName.startsWith("tiendastock-") || dbName === LEGACY_DB_NAME) return 0;
  if (!(await Dexie.exists(dbName))) return 0;
  const open = instances.get(dbName);
  const db = open ?? new OfflineDatabase(dbName);
  let kept = 0;
  try {
    await db.transaction("rw", db.products, db.meta, db.pendingSales, async () => {
      await db.products.clear();
      await db.meta.clear();
      await db.pendingSales.where("status").equals("synced").delete();
      kept = (await db.pendingSales.toArray()).filter(isUnsent).length;
    });
  } finally {
    db.close();
    instances.delete(dbName);
    ready.delete(dbName);
  }
  if (kept === 0) await Dexie.delete(dbName).catch(() => undefined);
  return kept;
}

/** Bases sin conexión por negocio que hay en este equipo (sin la vieja). */
export async function listOfflineStoreDbs(): Promise<string[]> {
  if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") return [];
  const all = await indexedDB.databases();
  return all
    .map((info) => info.name ?? "")
    .filter((name) => name.startsWith("tiendastock-") && name !== LEGACY_DB_NAME);
}

/** Solo tests: olvida las bases abiertas y su preparación. */
export function resetOfflineDbForTests(): void {
  for (const instance of instances.values()) instance.close();
  instances.clear();
  ready.clear();
}
