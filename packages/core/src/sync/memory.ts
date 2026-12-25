import type { SyncStorage, SyncStore, SyncStoreOps } from "./ports";
import type { CatalogProduct, PendingSale } from "./types";

interface MemoryData {
  products: Map<string, CatalogProduct>;
  sales: Map<string, PendingSale>;
  meta: Map<string, string>;
}

// JSON y no structuredClone: Hermes viejo no lo tiene.
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Base en memoria: para las pruebas del core y como referencia de cómo debe comportarse un
 * adaptador (la transacción deshace todo si falla). Una por negocio, como en las apps.
 */
export function createMemorySyncStorage(): SyncStorage & { data(): MemoryData } {
  let data: MemoryData = { products: new Map(), sales: new Map(), meta: new Map() };

  const ops = (get: () => MemoryData): SyncStoreOps => ({
    async getMeta(key) {
      return get().meta.get(key) ?? null;
    },
    async setMeta(key, value) {
      get().meta.set(key, value);
    },
    async countProducts() {
      return get().products.size;
    },
    async getProduct(id) {
      const product = get().products.get(id);
      return product ? copy(product) : undefined;
    },
    async putProduct(product) {
      get().products.set(product.id, copy(product));
    },
    async setProductStock(id, stock) {
      const product = get().products.get(id);
      if (product) product.stock = stock;
    },
    async productIds() {
      return [...get().products.keys()].sort();
    },
    async deleteProducts(ids) {
      for (const id of ids) get().products.delete(id);
    },
    async addSale(sale) {
      if (get().sales.has(sale.id)) throw new Error(`La venta ${sale.id} ya existe`);
      get().sales.set(sale.id, copy(sale));
    },
    async getSale(id) {
      const sale = get().sales.get(id);
      return sale ? copy(sale) : undefined;
    },
    async updateSales(ids, patch) {
      for (const id of ids) {
        const sale = get().sales.get(id);
        if (sale) Object.assign(sale, patch);
      }
    },
    async deleteSale(id) {
      get().sales.delete(id);
    },
    async salesWithStatus(statuses) {
      return [...get().sales.values()]
        .filter((sale) => statuses.includes(sale.status))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map(copy);
    },
    async countSalesWithStatus(status) {
      return [...get().sales.values()].filter((sale) => sale.status === status).length;
    },
  });

  const store: SyncStore = {
    ...ops(() => data),
    async transaction(run) {
      const snapshot: MemoryData = {
        products: new Map([...data.products].map(([id, product]) => [id, copy(product)])),
        sales: new Map([...data.sales].map(([id, sale]) => [id, copy(sale)])),
        meta: new Map(data.meta),
      };
      try {
        return await run(ops(() => data));
      } catch (error) {
        data = snapshot;
        throw error;
      }
    },
  };

  return {
    async open() {
      return store;
    },
    data: () => data,
  };
}
