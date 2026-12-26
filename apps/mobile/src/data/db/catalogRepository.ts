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

export type StockFilter = "all" | "low" | "out";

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
  return {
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
