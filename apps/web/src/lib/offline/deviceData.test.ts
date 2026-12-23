import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeCacheStorage } from "@/test/fakeCaches";
import { PAGES_CACHE } from "@/lib/pwa/runtimeCaching";
import {
  LAST_PULLED_AT_KEY,
  clearOfflineStoreData,
  offlineDbName,
  openOfflineDb,
  resetOfflineDbForTests,
  setOfflineScope,
  type OfflineProduct,
  type PendingSale,
} from "./db";
import { clearDeviceData, forgetPreviousUser } from "./deviceData";

const STORE_A = "11111111-1111-4111-8111-111111111111";
const STORE_B = "22222222-2222-4222-8222-222222222222";

const product: OfflineProduct = {
  id: "p1",
  name: "Pan",
  price: "1.00",
  stock: 5,
  unit: "unidad",
  qr_code: null,
  discount_type: null,
  discount_value: "0",
  effective_price: "1.00",
  deleted: false,
  serverUpdatedAt: "2026-12-01T00:00:00.000Z",
};

function sale(id: string, status: PendingSale["status"]): PendingSale {
  return {
    id,
    items: [{ product_id: "p1", product_name: "Pan", quantity: 1, unit_price: "1.00" }],
    payment_method: "efectivo",
    customer_name: null,
    discount_type: null,
    discount_value: "0",
    discount_source_override: null,
    totalEstimate: "1.00",
    createdAt: "2026-12-23T10:00:00.000Z",
    status,
    errorMessage: null,
  };
}

async function seedStore(storeId: string, sales: PendingSale[]) {
  setOfflineScope({ storeId, userId: "user-a" });
  const db = await openOfflineDb();
  await db.products.put(product);
  await db.meta.put({ key: LAST_PULLED_AT_KEY, value: "2026-12-23T00:00:00.000Z" });
  await db.pendingSales.bulkPut(sales);
}

async function contents(storeId: string) {
  const name = offlineDbName(storeId);
  if (!(await Dexie.exists(name))) return null;
  const db = new Dexie(name);
  db.version(1).stores({ products: "id, name, qr_code, deleted", pendingSales: "id, status, createdAt", meta: "key" });
  const result = {
    products: await db.table("products").count(),
    meta: await db.table("meta").count(),
    sales: (await db.table("pendingSales").toArray()).map((row: PendingSale) => `${row.id}:${row.status}`).sort(),
  };
  db.close();
  return result;
}

let storage: FakeCacheStorage;

beforeEach(async () => {
  resetOfflineDbForTests();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  storage = new FakeCacheStorage();
  vi.stubGlobal("caches", storage);
  localStorage.clear();
  await (await storage.open(PAGES_CACHE)).put(`${window.location.origin}/dashboard/pos`, new Response("<html>Vender</html>"));
});

afterEach(() => {
  setOfflineScope(null);
  vi.unstubAllGlobals();
});

describe("datos de la tienda en el equipo", () => {
  it("clearing a store keeps unsent and to-review sales, and drops catalog and sent sales", async () => {
    await seedStore(STORE_A, [sale("s1", "pending"), sale("s2", "conflict"), sale("s3", "held"), sale("s4", "synced")]);
    expect(await clearOfflineStoreData(offlineDbName(STORE_A))).toBe(3);
    expect(await contents(STORE_A)).toEqual({ products: 0, meta: 0, sales: ["s1:pending", "s2:conflict", "s3:held"] });
  });

  it("with nothing left to send, the store's database is deleted", async () => {
    await seedStore(STORE_A, [sale("s4", "synced")]);
    expect(await clearOfflineStoreData(offlineDbName(STORE_A))).toBe(0);
    expect(await contents(STORE_A)).toBeNull();
  });

  it("logout clears the saved pages and every store's data, except unsent sales", async () => {
    await seedStore(STORE_B, [sale("b1", "synced")]);
    await seedStore(STORE_A, [sale("a1", "pending")]);

    await clearDeviceData();

    expect(await storage.has(PAGES_CACHE)).toBe(false);
    expect(await contents(STORE_A)).toEqual({ products: 0, meta: 0, sales: ["a1:pending"] });
    expect(await contents(STORE_B)).toBeNull();
  });

  it("the same person coming back keeps everything", async () => {
    await seedStore(STORE_A, [sale("a1", "pending")]);
    expect(await forgetPreviousUser("user-a", STORE_A)).toBe(false);
    expect(await forgetPreviousUser("user-a", STORE_A)).toBe(false);
    expect(await storage.has(PAGES_CACHE)).toBe(true);
    expect((await contents(STORE_A))?.products).toBe(1);
  });

  it("another person on this device: their pages and other stores' data go, this store's catalog stays", async () => {
    await seedStore(STORE_B, [sale("b1", "pending"), sale("b2", "synced")]);
    await seedStore(STORE_A, []);
    await forgetPreviousUser("user-a", STORE_A);

    expect(await forgetPreviousUser("user-b", STORE_A)).toBe(true);

    expect(await storage.has(PAGES_CACHE)).toBe(false);
    expect((await contents(STORE_A))?.products).toBe(1);
    expect(await contents(STORE_B)).toEqual({ products: 0, meta: 0, sales: ["b1:pending"] });
  });

  it("never touches databases that are not store databases", async () => {
    expect(await clearOfflineStoreData("workbox-expiration")).toBe(0);
    expect(await clearOfflineStoreData("tiendastock-offline")).toBe(0);
  });
});
