import { computeEffectivePrice, type DiscountType } from "@inventory/core/pos";
import { scannedCodeCandidates } from "@inventory/core/pos/scanCode";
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

/** Los mismos filtros que la web (core STOCK_CHIPS). "expiring" se arma con ids que trae la API. */
export type StockFilter = "all" | "available" | "low" | "out" | "expiring" | "discount";
export type CatalogSort = "name" | "stock" | "price" | "updated_at";
export type SortDirection = "asc" | "desc";

export interface CatalogSearch {
  query?: string;
  stock?: StockFilter;
  /** Nombre de la categoría (el catálogo del teléfono la guarda por nombre); null = todas. */
  category?: string | null;
  sort?: CatalogSort;
  direction?: SortDirection;
  /** Solo para "Por vencer": los productos que la API marcó (vencidos o dentro del aviso). */
  ids?: string[];
  limit?: number;
  offset?: number;
}

const ORDER: Record<CatalogSort, string> = {
  name: "search",
  stock: "stock",
  price: "CAST(price AS REAL)",
  updated_at: "server_updated_at",
};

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

/** Descuento vigente (como el backend): tiene tipo y valor, y no tiene fin o todavía no terminó. Un "?" = ahora. */
const LIVE_DISCOUNT =
  "(discount_type IS NOT NULL AND CAST(discount_value AS REAL) > 0 AND (discount_ends_at IS NULL OR julianday(discount_ends_at) > julianday(?)))";

export function createCatalogRepository(db: SqlDatabase, now: () => Date = () => new Date()) {
  return {
    /** Busca por nombre, código, código de barras o categoría, sin importar tildes. */
    async search({ query = "", stock = "all", category = null, sort = "name", direction = "asc", ids, limit = 50, offset = 0 }: CatalogSearch) {
      const where: string[] = [];
      const params: (string | number)[] = [];
      const term = searchText(query);
      if (term) {
        where.push("(search LIKE ? ESCAPE '\\' OR sku = ? OR qr_code = ?)");
        params.push(likeTerm(term), query.trim(), query.trim());
      }
      if (stock === "out") where.push("stock <= 0");
      if (stock === "low") where.push("stock > 0 AND stock <= min_stock");
      if (stock === "available") where.push("stock > 0");
      if (stock === "discount") {
        where.push(LIVE_DISCOUNT);
        params.push(now().toISOString());
      }
      if (stock === "expiring") {
        const list = ids ?? [];
        if (list.length === 0) return [];
        where.push(`id IN (${list.map(() => "?").join(", ")})`);
        params.push(...list);
      }
      if (category) {
        where.push("category = ?");
        params.push(category);
      }
      // Desempate por nombre: con el mismo stock o precio el orden no salta entre páginas.
      const dir = direction === "desc" ? "DESC" : "ASC";
      const order = sort === "name" ? `search ${dir}` : `${ORDER[sort]} ${dir}, search ASC`;
      const sql = `SELECT * FROM products ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order}, id ASC LIMIT ? OFFSET ?`;
      const rows = await db.getAllAsync<ProductRow>(sql, [...params, limit, offset]);
      const clock = now();
      return rows.map((row) => toProduct(row, clock));
    },

    async getById(id: string): Promise<CatalogProduct | null> {
      const row = await db.getFirstAsync<ProductRow>("SELECT * FROM products WHERE id = ?", [id]);
      return row ? toProduct(row, now()) : null;
    },

    /** Tolera Bloq Mayús y el guion de un lector con otro idioma de teclado (scanCode.ts). */
    async findByCode(code: string): Promise<CatalogProduct | null> {
      for (const value of scannedCodeCandidates(code)) {
        const row = await db.getFirstAsync<ProductRow>("SELECT * FROM products WHERE qr_code = ? OR sku = ? LIMIT 1", [value, value]);
        if (row) return toProduct(row, now());
      }
      return null;
    },

    /** Las categorías que tienen productos en el teléfono, para filtrar sin conexión. */
    async categories(): Promise<string[]> {
      const rows = await db.getAllAsync<{ category: string }>(
        "SELECT DISTINCT category FROM products WHERE category IS NOT NULL AND category <> '' ORDER BY category ASC",
        [],
      );
      return rows.map((row) => row.category);
    },

    async counts(): Promise<{ total: number; low: number; out: number; discount: number }> {
      const row = await db.getFirstAsync<{ total: number; low: number; out: number; discount: number }>(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN stock > 0 AND stock <= min_stock THEN 1 ELSE 0 END), 0) AS low,
                COALESCE(SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END), 0) AS out,
                COALESCE(SUM(CASE WHEN ${LIVE_DISCOUNT} THEN 1 ELSE 0 END), 0) AS discount
           FROM products`,
        [now().toISOString()],
      );
      return { total: Number(row?.total ?? 0), low: Number(row?.low ?? 0), out: Number(row?.out ?? 0), discount: Number(row?.discount ?? 0) };
    },
  };
}

export type CatalogRepository = ReturnType<typeof createCatalogRepository>;
