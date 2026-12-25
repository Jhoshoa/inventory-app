import type {
  CatalogProduct,
  PendingSale,
  PendingSaleStatus,
  SyncChangePayload,
  SyncPullResponse,
  SyncPushResponse,
  SyncScope,
} from "./types";

/**
 * Operaciones sobre la base del negocio abierta. Cada app las implementa con lo suyo
 * (Dexie, SQLite); la batería de contrato (`./contract`) comprueba que se comporten igual.
 */
export interface SyncStoreOps {
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  countProducts(): Promise<number>;
  getProduct(id: string): Promise<CatalogProduct | undefined>;
  putProduct(product: CatalogProduct): Promise<void>;
  setProductStock(id: string, stock: number): Promise<void>;
  productIds(): Promise<string[]>;
  deleteProducts(ids: string[]): Promise<void>;
  addSale(sale: PendingSale): Promise<void>;
  getSale(id: string): Promise<PendingSale | undefined>;
  /** Cambia estado y mensaje de esas ventas (las que no existan se ignoran). */
  updateSales(ids: string[], patch: Pick<PendingSale, "status"> & Partial<Pick<PendingSale, "errorMessage">>): Promise<void>;
  deleteSale(id: string): Promise<void>;
  /** Ventas con alguno de esos estados, ordenadas por id. */
  salesWithStatus(statuses: PendingSaleStatus[]): Promise<PendingSale[]>;
  countSalesWithStatus(status: PendingSaleStatus): Promise<number>;
}

/** La base de UN negocio: queda fija durante toda la operación aunque la sesión cambie. */
export interface SyncStore extends SyncStoreOps {
  /** Todo o nada: si `run` falla, no queda ningún cambio. Dentro solo se usa `tx`. */
  transaction<T>(run: (tx: SyncStoreOps) => Promise<T>): Promise<T>;
}

export interface SyncStorage {
  /** Abre la base del negocio de la sesión actual. */
  open(): Promise<SyncStore>;
}

export type PullOutcome = { ok: true; data: SyncPullResponse } | { ok: false };

export type PushOutcome =
  | { kind: "ok"; data: SyncPushResponse }
  /** Sin red o el servidor no respondió. */
  | { kind: "network" }
  /** Respondió con error; `code` es el `code` del cuerpo si lo trae. */
  | { kind: "http"; status: number; code: string | null };

export interface SyncRequestContext {
  deviceId: string;
  /** Viaja como `x-store-id`: si la sesión ya es de otro negocio, la API lo rechaza. */
  storeId?: string;
  /** Viaja como `x-branch-id`. */
  branchId?: string | null;
}

/** Cómo llegar a la API: la web por su proxy (`/api/sync/*`), el móvil con su cliente. */
export interface SyncTransport {
  pull(request: SyncRequestContext & { since: string }): Promise<PullOutcome>;
  push(request: SyncRequestContext & { changes: SyncChangePayload[] }): Promise<PushOutcome>;
}

export interface SyncEngineDeps {
  storage: SyncStorage;
  transport: SyncTransport;
  getScope(): SyncScope | null;
  getDeviceId(): string;
  newId(): string;
  /** Para las pruebas; por defecto la hora del equipo. */
  now?(): Date;
}
