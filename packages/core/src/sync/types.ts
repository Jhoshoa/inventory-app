import type { ProductLocationSummary } from "../products/locations";

/** Producto del catálogo guardado en el equipo (Dexie en la web, SQLite en el móvil). */
export interface CatalogProduct {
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
  /** Llega con el sync. */
  locations?: ProductLocationSummary[];
  /** Para buscar y filtrar en el equipo (el móvil los usa; los guardados antes no los traen). */
  sku?: string | null;
  category?: string | null;
  min_stock?: number;
  photo_url?: string | null;
  /**
   * Stock que informó el servidor en la última descarga (sin descontar las ventas de este
   * equipo que aún no registró). Sirve para no devolver de más al descartar una venta.
   */
  server_stock?: number;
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

/** Venta hecha sin conexión, guardada en el equipo hasta que el servidor la acepte. */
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
  /** Negocio y persona de la venta (plan de sucursales §7). */
  storeId?: string;
  userId?: string;
  /** Sucursal de la venta (Fase 1d): se envía a esa sucursal aunque después se entre con
   * otra. Sin ella (guardadas antes), la API usa la de siempre (la Principal). */
  branchId?: string;
}

/** Negocio, persona y sucursal de la sesión. */
export interface SyncScope {
  storeId: string;
  userId: string;
  branchId?: string | null;
}

export interface QueueSaleInput {
  items: PendingSaleItem[];
  paymentMethod: string;
  customerName: string | null;
  discountType: "percentage" | "fixed" | null;
  discountValue: string;
  discountSourceOverride: string | null;
  totalEstimate: string;
}

export interface FlushResult {
  synced: number;
  conflicts: number;
  held: number;
}

export interface UnsentSales {
  /** Sin enviar todavía (esperan internet). */
  pending: number;
  /** Por revisar (la API no las aceptó). */
  conflicts: number;
}

// --- Lo que viaja por /sync/push y /sync/pull (backend: presentation/schemas/sync).

/**
 * Lo que se pide a /sync/pull. El motor solo usa el catálogo: sin ventas ni movimientos de
 * stock, la primera descarga de un equipo baja mucho menos (antes, todo el historial).
 */
export const SYNC_PULL_ENTITIES = ["product"] as const;

/** Ventas por envío a /sync/push (la API acepta hasta 1000). */
export const SYNC_PUSH_BATCH = 200;

export interface SyncChangePayload {
  client_change_id: string;
  entity: "product" | "sale" | "stock_movement";
  operation: "upsert" | "delete" | "create";
  entity_id: string;
  client_created_at: string;
  payload: Record<string, unknown>;
}

export interface SyncChangeResult {
  client_change_id: string;
  entity: string;
  operation: string;
  entity_id: string;
  status: "accepted" | "duplicate" | "rejected" | "conflict" | "held";
  server_version: number | null;
  server_updated_at: string | null;
  error: { code: string; detail: string } | null;
}

export interface SyncPushResponse {
  results: SyncChangeResult[];
  server_time: string;
}

export interface SyncPullChange {
  entity: "product" | "sale" | "stock_movement";
  operation: "upsert" | "delete" | "create";
  entity_id: string;
  server_version: number | null;
  server_updated_at: string;
  payload: Record<string, unknown>;
}

export interface SyncPullResponse {
  changes: SyncPullChange[];
  server_time: string;
}
