import * as SQLite from "expo-sqlite";
import { createCatalogRepository, type CatalogRepository } from "./catalogRepository";
import { migrate } from "./migrations";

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

let current: { name: string; db: SQLite.SQLiteDatabase; repo: CatalogRepository } | null = null;
let opening: Promise<CatalogRepository> | null = null;

export async function openCatalog(scope: Scope): Promise<CatalogRepository> {
  const name = databaseName(scope);
  if (current?.name === name) return current.repo;
  if (opening) {
    const repo = await opening;
    if (current?.name === name) return repo;
  }
  opening = (async () => {
    if (current) await current.db.closeAsync().catch(() => undefined);
    const db = await SQLite.openDatabaseAsync(name);
    // WAL: lecturas (la lista) y escrituras (el sync) no se bloquean entre sí.
    await db.execAsync("PRAGMA journal_mode = WAL;");
    await migrate(db);
    const repo = createCatalogRepository(db);
    current = { name, db, repo };
    return repo;
  })().finally(() => {
    opening = null;
  });
  return opening;
}

/** Al cerrar sesión: borra la base de ese negocio del teléfono. */
export async function deleteCatalog(scope: Scope): Promise<void> {
  const name = databaseName(scope);
  if (current?.name === name) {
    await current.db.closeAsync().catch(() => undefined);
    current = null;
  }
  await SQLite.deleteDatabaseAsync(name).catch(() => undefined);
}
