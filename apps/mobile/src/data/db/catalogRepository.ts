import { computeEffectivePrice, type DiscountType } from "@inventory/core/pos";
import { searchText } from "@inventory/core/text";
import type { SqlDatabase } from "./sql";

export interface ProductLocation {
  label: string;
  kind: string;
}

export interface CatalogProduct {
  id: string;
  name: string;
  price: string;
  effectivePrice: string;
  discountType: DiscountType | null;
  discountValue: string;
  discountEndsAt: string | null;
  stock: number;
  minStock: number;
  unit: string;
  sku: string | null;
  qrCode: string | null;
  category: string | null;
  photoUrl: string | null;
  locations: ProductLocation[];
}

/** Un cambio de producto de /sync/pull (ver apps/backend sync_repository.py). */
export interface PullProductChange {
  entity: string;
  operation: "upsert" | "delete" | string;
  entity_id: string;
  server_updated_at: string;
  payload: Record<string, unknown>;
}

export type StockFilter = "all" | "low" | "out";

const LAST_PULLED_AT = "last_pulled_at";
const LAST_SYNCED_AT = "last_synced_at";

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
}

const str = (value: unknown): string | null => (value === null || value === undefined || value === "" ? null : String(value));
const int = (value: unknown, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
};

function parseLocations(value: unknown): ProductLocation[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is { label: unknown; kind: unknown } => !!item && typeof item === "object" && "label" in item)
    .map((item) => ({ label: String(item.label), kind: String(item.kind ?? "") }));
}

function toProduct(row: ProductRow, now: Date): CatalogProduct {
  const discountType = row.discount_type === "percentage" || row.discount_type === "fixed" ? row.discount_type : null;
  let locations: ProductLocation[] = [];
  try {
    locations = parseLocations(JSON.parse(row.locations));
  } catch {
    locations = [];
  }
  return {
    id: row.id,
    name: row.name,
    price: row.price,
    // Se recalcula al leer: un descuento puede vencer después de bajado el catálogo.
    effectivePrice: computeEffectivePrice(row.price, discountType, row.discount_value, row.discount_ends_at, now),
    discountType,
    discountValue: row.discount_value,
    discountEndsAt: row.discount_ends_at,
    stock: row.stock,
    minStock: row.min_stock,
    unit: row.unit,
    sku: row.sku,
    qrCode: row.qr_code,
    category: row.category,
    photoUrl: row.photo_url,
    locations,
  };
}

/** % y _ son comodines de LIKE: se escapan para buscar el texto tal cual. */
function likeTerm(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export function createCatalogRepository(db: SqlDatabase, now: () => Date = () => new Date()) {
  async function getMeta(key: string): Promise<string | null> {
    const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM meta WHERE key = ?", [key]);
    return row?.value ?? null;
  }
  async function setMeta(key: string, value: string) {
    await db.runAsync("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value]);
  }

  return {
    lastPulledAt: () => getMeta(LAST_PULLED_AT),
    lastSyncedAt: () => getMeta(LAST_SYNCED_AT),

    /**
     * Guarda una respuesta de /sync/pull en una sola transacción: o queda todo, o nada
     * (un corte a la mitad no deja el catálogo a medias ni adelanta la fecha del sync).
     */
    async applyPull(changes: PullProductChange[], serverTime: string, fullSync: boolean): Promise<number> {
      let updated = 0;
      await db.withTransactionAsync(async () => {
        const seen = new Set<string>();
        for (const change of changes) {
          if (change.entity !== "product") continue;
          updated += 1;
          seen.add(change.entity_id);
          if (change.operation === "delete" || change.payload.deleted_at) {
            await db.runAsync("DELETE FROM products WHERE id = ?", [change.entity_id]);
            continue;
          }
          const p = change.payload;
          const name = String(p.name ?? "");
          const price = String(p.price ?? "0");
          const discountType = p.discount_type === "percentage" || p.discount_type === "fixed" ? p.discount_type : null;
          const discountValue = String(p.discount_value ?? "0");
          const discountEndsAt = str(p.discount_ends_at);
          await db.runAsync(
            `INSERT OR REPLACE INTO products
              (id, name, search, price, effective_price, discount_type, discount_value, discount_ends_at,
               stock, min_stock, unit, sku, qr_code, category, photo_url, locations, server_updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              change.entity_id,
              name,
              searchText([name, str(p.sku), str(p.qr_code), str(p.category)].filter(Boolean).join(" ")),
              price,
              computeEffectivePrice(price, discountType, discountValue, discountEndsAt, now()),
              discountType,
              discountValue,
              discountEndsAt,
              int(p.stock),
              int(p.min_stock),
              String(p.unit ?? "unidad"),
              str(p.sku),
              str(p.qr_code),
              str(p.category),
              str(p.photo_url),
              JSON.stringify(parseLocations(p.locations)),
              change.server_updated_at,
            ],
          );
        }
        if (fullSync) {
          // La descarga completa trae todo el catálogo: lo que no vino ya no es de esta sucursal.
          const ids = await db.getAllAsync<{ id: string }>("SELECT id FROM products", []);
          for (const { id } of ids) {
            if (!seen.has(id)) await db.runAsync("DELETE FROM products WHERE id = ?", [id]);
          }
        }
        await setMeta(LAST_PULLED_AT, serverTime);
        await setMeta(LAST_SYNCED_AT, now().toISOString());
      });
      return updated;
    },

    /** Busca por nombre, código, código de barras o categoría, sin importar tildes. */
    async search({ query = "", stock = "all", limit = 50, offset = 0 }: { query?: string; stock?: StockFilter; limit?: number; offset?: number }) {
      const where: string[] = [];
      const params: (string | number)[] = [];
      const term = searchText(query);
      if (term) {
        where.push("(search LIKE ? ESCAPE '\\' OR sku = ? OR qr_code = ?)");
        params.push(likeTerm(term), query.trim(), query.trim());
      }
      if (stock === "out") where.push("stock <= 0");
      if (stock === "low") where.push("stock > 0 AND stock <= min_stock");
      const sql = `SELECT * FROM products ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY search ASC LIMIT ? OFFSET ?`;
      const rows = await db.getAllAsync<ProductRow>(sql, [...params, limit, offset]);
      const clock = now();
      return rows.map((row) => toProduct(row, clock));
    },

    async getById(id: string): Promise<CatalogProduct | null> {
      const row = await db.getFirstAsync<ProductRow>("SELECT * FROM products WHERE id = ?", [id]);
      return row ? toProduct(row, now()) : null;
    },

    async findByCode(code: string): Promise<CatalogProduct | null> {
      const value = code.trim();
      if (!value) return null;
      const row = await db.getFirstAsync<ProductRow>("SELECT * FROM products WHERE qr_code = ? OR sku = ? LIMIT 1", [value, value]);
      return row ? toProduct(row, now()) : null;
    },

    async counts(): Promise<{ total: number; low: number; out: number }> {
      const row = await db.getFirstAsync<{ total: number; low: number; out: number }>(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN stock > 0 AND stock <= min_stock THEN 1 ELSE 0 END), 0) AS low,
                COALESCE(SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END), 0) AS out
           FROM products`,
        [],
      );
      return { total: Number(row?.total ?? 0), low: Number(row?.low ?? 0), out: Number(row?.out ?? 0) };
    },
  };
}

export type CatalogRepository = ReturnType<typeof createCatalogRepository>;
