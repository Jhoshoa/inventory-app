import type { CatalogProduct, PendingSale, PendingSaleStatus, SyncStore, SyncStoreOps } from "@inventory/core/sync";
import { searchText } from "@inventory/core/text";
import type { SqlDatabase, SqlValue } from "./sql";

/**
 * La base del negocio (SQLite) para el motor de sync del core (plan móvil M3).
 * La misma batería de contrato que prueba Dexie en la web la prueba acá (sqliteSyncStorage.test.ts).
 *
 * Escrituras en fila: expo-sqlite comparte una conexión, y una transacción abierta incluye
 * cualquier escritura que llegue mientras tanto. Sin la fila, si la descarga del catálogo
 * fallara a la mitad, el ROLLBACK también desharía una venta guardada en ese momento.
 */
export function createSqliteSyncStore(db: SqlDatabase): SyncStore {
  let queue: Promise<unknown> = Promise.resolve();
  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  }

  const ops = (write: <T>(task: () => Promise<T>) => Promise<T>): SyncStoreOps => ({
    async getMeta(key) {
      const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM meta WHERE key = ?", [key]);
      return row?.value ?? null;
    },
    setMeta: (key, value) =>
      write(async () => {
        await db.runAsync("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value]);
      }),
    async countProducts() {
      const row = await db.getFirstAsync<{ total: number }>("SELECT COUNT(*) AS total FROM products", []);
      return Number(row?.total ?? 0);
    },
    async getProduct(id) {
      const row = await db.getFirstAsync<ProductRow>("SELECT * FROM products WHERE id = ?", [id]);
      return row ? productFromRow(row) : undefined;
    },
    putProduct: (product) =>
      write(async () => {
        await db.runAsync(
          `INSERT OR REPLACE INTO products
            (id, name, search, price, effective_price, discount_type, discount_value, discount_ends_at,
             stock, min_stock, unit, sku, qr_code, category, photo_url, locations, server_updated_at, deleted, server_stock)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          productRow(product),
        );
      }),
    setProductStock: (id, stock) =>
      write(async () => {
        await db.runAsync("UPDATE products SET stock = ? WHERE id = ?", [stock, id]);
      }),
    async productIds() {
      return (await db.getAllAsync<{ id: string }>("SELECT id FROM products", [])).map((row) => row.id);
    },
    deleteProducts: (ids) =>
      write(async () => {
        // De a pedazos: SQLite limita la cantidad de parámetros por consulta.
        for (let i = 0; i < ids.length; i += 200) {
          const chunk = ids.slice(i, i + 200);
          await db.runAsync(`DELETE FROM products WHERE id IN (${chunk.map(() => "?").join(",")})`, chunk);
        }
      }),
    addSale: (sale) =>
      write(async () => {
        await db.runAsync("INSERT INTO pending_sales (id, status, created_at, data) VALUES (?, ?, ?, ?)", [
          sale.id,
          sale.status,
          sale.createdAt,
          JSON.stringify(sale),
        ]);
      }),
    async getSale(id) {
      const row = await db.getFirstAsync<{ data: string }>("SELECT data FROM pending_sales WHERE id = ?", [id]);
      return row ? (JSON.parse(row.data) as PendingSale) : undefined;
    },
    updateSales: (ids, patch) =>
      write(async () => {
        for (const id of ids) {
          const row = await db.getFirstAsync<{ data: string }>("SELECT data FROM pending_sales WHERE id = ?", [id]);
          if (!row) continue;
          const sale: PendingSale = { ...(JSON.parse(row.data) as PendingSale), ...patch };
          await db.runAsync("UPDATE pending_sales SET status = ?, data = ? WHERE id = ?", [sale.status, JSON.stringify(sale), id]);
        }
      }),
    deleteSale: (id) =>
      write(async () => {
        await db.runAsync("DELETE FROM pending_sales WHERE id = ?", [id]);
      }),
    async salesWithStatus(statuses: PendingSaleStatus[]) {
      if (statuses.length === 0) return [];
      const rows = await db.getAllAsync<{ data: string }>(
        `SELECT data FROM pending_sales WHERE status IN (${statuses.map(() => "?").join(",")}) ORDER BY id ASC`,
        statuses,
      );
      return rows.map((row) => JSON.parse(row.data) as PendingSale);
    },
    async countSalesWithStatus(status) {
      const row = await db.getFirstAsync<{ total: number }>("SELECT COUNT(*) AS total FROM pending_sales WHERE status = ?", [status]);
      return Number(row?.total ?? 0);
    },
  });

  // Fuera de una transacción cada escritura espera su turno; dentro, ya se tiene el turno.
  const outside = ops(exclusive);
  const inside = ops((task) => task());

  return {
    ...outside,
    transaction: (run) =>
      exclusive(async () => {
        let result!: Awaited<ReturnType<typeof run>>;
        await db.withTransactionAsync(async () => {
          result = await run(inside);
        });
        return result;
      }),
  };
}

interface ProductRow {
  id: string;
  name: string;
  price: string;
  effective_price: string;
  discount_type: string | null;
  discount_value: string;
  discount_ends_at: string | null;
  stock: number;
  min_stock: number;
  unit: string;
  sku: string | null;
  qr_code: string | null;
  category: string | null;
  photo_url: string | null;
  locations: string;
  server_updated_at: string;
  deleted: number;
  server_stock: number | null;
}

function productRow(product: CatalogProduct): SqlValue[] {
  return [
    product.id,
    product.name,
    searchText([product.name, product.sku, product.qr_code, product.category].filter(Boolean).join(" ")),
    product.price,
    product.effective_price,
    product.discount_type,
    product.discount_value,
    product.discount_ends_at ?? null,
    product.stock,
    product.min_stock ?? 0,
    product.unit,
    product.sku ?? null,
    product.qr_code,
    product.category ?? null,
    product.photo_url ?? null,
    JSON.stringify(product.locations ?? []),
    product.serverUpdatedAt,
    product.deleted ? 1 : 0,
    typeof product.server_stock === "number" ? product.server_stock : null,
  ];
}

function productFromRow(row: ProductRow): CatalogProduct {
  let locations: CatalogProduct["locations"] = [];
  try {
    const parsed: unknown = JSON.parse(row.locations);
    locations = Array.isArray(parsed) ? (parsed as CatalogProduct["locations"]) : [];
  } catch {
    locations = [];
  }
  return {
    id: row.id,
    name: row.name,
    price: row.price,
    stock: Number(row.stock),
    unit: row.unit,
    qr_code: row.qr_code,
    discount_type: row.discount_type === "percentage" || row.discount_type === "fixed" ? row.discount_type : null,
    discount_value: row.discount_value,
    discount_ends_at: row.discount_ends_at,
    effective_price: row.effective_price,
    locations,
    sku: row.sku,
    category: row.category,
    min_stock: Number(row.min_stock),
    photo_url: row.photo_url,
    deleted: Number(row.deleted) === 1,
    serverUpdatedAt: row.server_updated_at,
    ...(row.server_stock === null || row.server_stock === undefined ? {} : { server_stock: Number(row.server_stock) }),
  };
}
