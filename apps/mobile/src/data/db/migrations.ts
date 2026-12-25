import type { SqlDatabase } from "./sql";

/**
 * Migraciones de la base local, en orden. Se aplican al abrir (PRAGMA user_version).
 * Regla: nunca se edita una migración ya publicada; se agrega la siguiente.
 */
export const MIGRATIONS: string[] = [
  // 1 · Catálogo de la sucursal y datos del sync (plan móvil M2).
  `
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    search TEXT NOT NULL,
    price TEXT NOT NULL,
    effective_price TEXT NOT NULL,
    discount_type TEXT,
    discount_value TEXT NOT NULL DEFAULT '0',
    discount_ends_at TEXT,
    stock INTEGER NOT NULL DEFAULT 0,
    min_stock INTEGER NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'unidad',
    sku TEXT,
    qr_code TEXT,
    category TEXT,
    photo_url TEXT,
    locations TEXT NOT NULL DEFAULT '[]',
    server_updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_products_search ON products (search);
  CREATE INDEX IF NOT EXISTS idx_products_sku ON products (sku);
  CREATE INDEX IF NOT EXISTS idx_products_qr ON products (qr_code);
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
  `,
];

export async function migrate(db: SqlDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version", []);
  const current = row?.user_version ?? 0;
  for (let version = current; version < MIGRATIONS.length; version += 1) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(MIGRATIONS[version]);
      await db.execAsync(`PRAGMA user_version = ${version + 1}`);
    });
  }
  return MIGRATIONS.length;
}
