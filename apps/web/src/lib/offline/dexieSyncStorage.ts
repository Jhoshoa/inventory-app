import type { SyncStorage, SyncStore, SyncStoreOps } from "@inventory/core/sync";
import { openOfflineDb } from "./db";

type OfflineDatabase = Awaited<ReturnType<typeof openOfflineDb>>;

/** Las operaciones del motor sobre UNA base de Dexie (la del negocio al empezar). */
function dexieOps(db: OfflineDatabase): SyncStoreOps {
  return {
    async getMeta(key) {
      return (await db.meta.get(key))?.value ?? null;
    },
    async setMeta(key, value) {
      await db.meta.put({ key, value });
    },
    countProducts: () => db.products.count(),
    getProduct: (id) => db.products.get(id),
    async putProduct(product) {
      await db.products.put(product);
    },
    async setProductStock(id, stock) {
      await db.products.update(id, { stock });
    },
    async productIds() {
      return (await db.products.toCollection().primaryKeys()).sort();
    },
    async deleteProducts(ids) {
      await db.products.bulkDelete(ids);
    },
    async addSale(sale) {
      await db.pendingSales.add(sale);
    },
    getSale: (id) => db.pendingSales.get(id),
    async updateSales(ids, patch) {
      if (ids.length === 0) return;
      await db.pendingSales.where("id").anyOf(ids).modify(patch);
    },
    async deleteSale(id) {
      await db.pendingSales.delete(id);
    },
    // El índice por estado devuelve por id dentro de cada estado; con varios estados se
    // ordena acá para que sea igual que en las otras bases.
    async salesWithStatus(statuses) {
      const sales = await db.pendingSales.where("status").anyOf(statuses).toArray();
      return sales.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },
    countSalesWithStatus: (status) => db.pendingSales.where("status").equals(status).count(),
  };
}

/** Base del motor de sync en el navegador: una por negocio y sucursal (`openOfflineDb`). */
export function dexieSyncStorage(open: () => Promise<OfflineDatabase> = openOfflineDb): SyncStorage {
  return {
    async open(): Promise<SyncStore> {
      const db = await open();
      const ops = dexieOps(db);
      return {
        ...ops,
        // Dentro de la transacción solo hay operaciones de Dexie (ningún fetch): Dexie la
        // mantiene abierta y la deshace entera si algo falla.
        transaction: (run) => db.transaction("rw", db.products, db.pendingSales, db.meta, () => run(ops)),
      };
    },
  };
}
