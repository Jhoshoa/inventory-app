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
  // 2 · Ventas sin conexión y motor de sync del core (plan móvil M3).
  // La venta se guarda entera en `data` (JSON); `status` e `id` van aparte para buscarlas.
  // La marca de la descarga pasa a la clave del core (`lastPulledAt`): no se baja todo de nuevo.
  `
  CREATE TABLE IF NOT EXISTS pending_sales (
    id TEXT PRIMARY KEY NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pending_sales_status ON pending_sales (status);
  ALTER TABLE products ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
  INSERT OR IGNORE INTO meta (key, value) SELECT 'lastPulledAt', value FROM meta WHERE key = 'last_pulled_at';
  DELETE FROM meta WHERE key = 'last_pulled_at';
  `,
  // 3 · Stock que informó el servidor (para no devolver de más al descartar una venta).
  `
  ALTER TABLE products ADD COLUMN server_stock INTEGER;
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
