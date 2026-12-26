import * as SQLite from "expo-sqlite";
import { createCatalogRepository, type CatalogRepository } from "./catalogRepository";
import type { SyncStore } from "@inventory/core/sync";
import { migrate } from "./migrations";
import { createSqliteSyncStore } from "./sqliteSyncStorage";

/**
 * Una base local por negocio + sucursal (igual que la web con Dexie): al cambiar de tienda
 * o de cuenta nunca se mezclan catálogos ni ventas pendientes.
 */
export interface Scope {
  storeId: string;
  branchId: string | null;
}

const safe = (value: string) => value.replace(/[^a-zA-Z0-9-]/g, "");

export function databaseName(scope: Scope): string {
  return `catalog-${safe(scope.storeId)}-${scope.branchId ? safe(scope.branchId) : "principal"}.db`;
}

interface OpenDatabase {
  name: string;
  db: SQLite.SQLiteDatabase;
  repo: CatalogRepository;
  sync: SyncStore;
}

/**
 * Una conexión por base, abierta hasta cerrar sesión. Al cambiar de tienda no se cierra la
 * anterior: un envío de ventas que todavía corre ahí terminaría con error a la mitad.
 */
const open = new Map<string, OpenDatabase>();
const opening = new Map<string, Promise<OpenDatabase>>();

/** Lecturas del catálogo (lista, búsqueda, detalle). */
export async function openCatalog(scope: Scope): Promise<CatalogRepository> {
  return (await openDatabase(scope)).repo;
}

/** La misma base, para el motor de sync del core (ventas y descarga del catálogo). */
export async function openSyncStore(scope: Scope): Promise<SyncStore> {
  return (await openDatabase(scope)).sync;
}

function openDatabase(scope: Scope): Promise<OpenDatabase> {
  const name = databaseName(scope);
  const ready = open.get(name);
  if (ready) return Promise.resolve(ready);
  const pending = opening.get(name);
  if (pending) return pending;
  const task = (async () => {
    const db = await SQLite.openDatabaseAsync(name);
    // WAL: lecturas (la lista) y escrituras (el sync) no se bloquean entre sí.
    await db.execAsync("PRAGMA journal_mode = WAL;");
    await migrate(db);
    const sync = createSqliteSyncStore(db);
    await releaseStuckSales(sync);
    const entry = { name, db, repo: createCatalogRepository(db), sync };
    open.set(name, entry);
    return entry;
  })().finally(() => opening.delete(name));
  opening.set(name, task);
  return task;
}

/**
 * Ventas que quedaron "enviando" porque la app se cerró a mitad del envío: vuelven a
 * pendientes (igual que la web). Reenviarlas no las duplica: cada una lleva su id.
 */
export async function releaseStuckSales(sync: SyncStore): Promise<void> {
  const stuck = await sync.salesWithStatus(["syncing"]);
  if (stuck.length > 0) await sync.updateSales(stuck.map((sale) => sale.id), { status: "pending" });
}

/** Al cerrar sesión: borra la base de ese negocio del teléfono. */
export async function deleteCatalog(scope: Scope): Promise<void> {
  const name = databaseName(scope);
  const entry = open.get(name) ?? (await opening.get(name)?.catch(() => undefined));
  open.delete(name);
  if (entry) await entry.db.closeAsync().catch(() => undefined);
  await SQLite.deleteDatabaseAsync(name).catch(() => undefined);
}
