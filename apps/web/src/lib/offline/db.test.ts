import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getOfflineDb,
  getOfflineScope,
  LAST_PULLED_AT_KEY,
  LEGACY_DB_NAME,
  migrateLegacyDb,
  offlineDbName,
  openOfflineDb,
  resetOfflineDbForTests,
  setOfflineScope,
  type OfflineProduct,
  type PendingSale,
} from "./db";
import { flushPendingSales, pullCatalog, queueSale } from "./syncEngine";

const STORE_A = "11111111-1111-4111-8111-111111111111";
const STORE_B = "22222222-2222-4222-8222-222222222222";

function product(id: string, stock = 5): OfflineProduct {
  return {
    id,
    name: `Producto ${id}`,
    price: "10.00",
    stock,
    unit: "unidad",
    qr_code: null,
    discount_type: null,
    discount_value: "0",
    effective_price: "10.00",
    deleted: false,
    serverUpdatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function sale(id: string, status: PendingSale["status"], extra: Partial<PendingSale> = {}): PendingSale {
  return {
    id,
    items: [{ product_id: "p1", product_name: "Pan", quantity: 1, unit_price: "10.00" }],
    payment_method: "efectivo",
    customer_name: null,
    discount_type: null,
    discount_value: "0",
    discount_source_override: null,
    totalEstimate: "10.00",
    createdAt: "2026-12-20T10:00:00.000Z",
    status,
    errorMessage: null,
    ...extra,
  };
}

/** La base de antes de la Fase 0, como la dejó la versión anterior de la app. */
async function seedLegacy(sales: PendingSale[], products: OfflineProduct[] = []) {
  const legacy = new Dexie(LEGACY_DB_NAME);
  legacy.version(1).stores({ products: "id, name, qr_code, deleted", pendingSales: "id, status, createdAt", meta: "key" });
  await legacy.table("pendingSales").bulkPut(sales);
  await legacy.table("products").bulkPut(products);
  await legacy.table("meta").put({ key: LAST_PULLED_AT_KEY, value: "2026-12-20T00:00:00.000Z" });
  legacy.close();
}

const saleInput = {
  items: [{ product_id: "p1", product_name: "Pan", quantity: 1, unit_price: "10.00" }],
  paymentMethod: "efectivo",
  customerName: null,
  discountType: null,
  discountValue: "0",
  discountSourceOverride: null,
  totalEstimate: "10.00",
};

function pushOk() {
  return vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { changes: Array<{ client_change_id: string }> };
    return {
      ok: true,
      json: async () => ({
        results: body.changes.map((change) => ({
          client_change_id: change.client_change_id,
          entity: "sale",
          operation: "create",
          entity_id: change.client_change_id,
          status: "accepted",
          server_version: 1,
          server_updated_at: new Date().toISOString(),
          error: null,
        })),
        server_time: new Date().toISOString(),
      }),
    };
  });
}

async function wipe() {
  resetOfflineDbForTests();
  for (const name of [LEGACY_DB_NAME, offlineDbName(STORE_A), offlineDbName(STORE_B)]) await Dexie.delete(name);
}

beforeEach(async () => {
  await wipe();
  setOfflineScope({ storeId: STORE_A, userId: "user-1" });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("scope", () => {
  it("uses one database per business", () => {
    expect(getOfflineDb().name).toBe(`tiendastock-${STORE_A}`);
    setOfflineScope({ storeId: STORE_B, userId: "user-1" });
    expect(getOfflineDb().name).toBe(`tiendastock-${STORE_B}`);
  });

  it("refuses to open without a business or with odd ids", async () => {
    setOfflineScope(null);
    expect(() => getOfflineDb()).toThrow();
    await expect(openOfflineDb()).rejects.toThrow();
    setOfflineScope({ storeId: "../otra", userId: "user-1" });
    expect(getOfflineScope()).toBeNull();
  });
});

describe("migration from the old single database", () => {
  it("moves unsent sales with the session business and person, and the catalog", async () => {
    await seedLegacy(
      [
        sale("s-pending", "pending"),
        sale("s-syncing", "syncing"),
        sale("s-conflict", "conflict", { errorMessage: "Stock insuficiente" }),
        sale("s-held", "held"),
        sale("s-synced", "synced"),
      ],
      [product("p1", 3), product("p2", 8)],
    );

    const db = await openOfflineDb();

    const sales = await db.pendingSales.orderBy("id").toArray();
    expect(sales.map((s) => [s.id, s.status, s.storeId, s.userId])).toEqual([
      ["s-conflict", "conflict", STORE_A, "user-1"],
      ["s-held", "held", STORE_A, "user-1"],
      ["s-pending", "pending", STORE_A, "user-1"],
      // Quedó "enviando" al cerrar la versión anterior: se vuelve a enviar.
      ["s-syncing", "pending", STORE_A, "user-1"],
    ]);
    expect(sales.find((s) => s.id === "s-conflict")?.errorMessage).toBe("Stock insuficiente");
    // Catálogo para vender sin internet; sin marca de descarga: la próxima es completa.
    expect((await db.products.toArray()).map((p) => [p.id, p.stock])).toEqual([["p1", 3], ["p2", 8]]);
    expect(await db.meta.get(LAST_PULLED_AT_KEY)).toBeUndefined();
    await vi.waitFor(async () => expect(await Dexie.exists(LEGACY_DB_NAME)).toBe(false));
  });

  it("does nothing without an old database", async () => {
    const db = getOfflineDb();
    expect(await migrateLegacyDb(db, { storeId: STORE_A, userId: "user-1" })).toBe(0);
  });

  it("never duplicates or rewinds a sale when it runs again", async () => {
    await seedLegacy([sale("s1", "pending"), sale("s2", "pending")]);
    const db = getOfflineDb();
    // Una corrida anterior ya la copió y se envió, pero no alcanzó a borrar la base vieja.
    await db.pendingSales.put(sale("s1", "synced", { storeId: STORE_A, userId: "user-1" }));

    expect(await migrateLegacyDb(db, { storeId: STORE_A, userId: "user-9" })).toBe(1);
    expect((await db.pendingSales.get("s1"))?.status).toBe("synced");
    expect((await db.pendingSales.get("s2"))?.userId).toBe("user-9");
    expect(await db.pendingSales.count()).toBe(2);
  });

  it("keeps the business catalog when it already has one", async () => {
    await seedLegacy([], [product("old")]);
    const db = getOfflineDb();
    await db.products.put(product("mine"));

    await migrateLegacyDb(db, { storeId: STORE_A, userId: "user-1" });

    expect((await db.products.toArray()).map((p) => p.id)).toEqual(["mine"]);
  });
});

describe("sales per business and person", () => {
  it("stamps each queued sale with its business and person", async () => {
    const queued = await queueSale(saleInput);
    const stored = await getOfflineDb().pendingSales.get(queued.id);
    expect([stored?.storeId, stored?.userId]).toEqual([STORE_A, "user-1"]);
  });

  it("sends a sale only from its own business, with the business header", async () => {
    const queued = await queueSale(saleInput);
    const fetchMock = pushOk();
    vi.stubGlobal("fetch", fetchMock);

    // Otra sesión, otro negocio: la venta de A no se envía desde B.
    setOfflineScope({ storeId: STORE_B, userId: "user-2" });
    expect(await flushPendingSales()).toEqual({ synced: 0, conflicts: 0, held: 0 });
    expect(fetchMock).not.toHaveBeenCalled();

    // De vuelta en A: se envía con su negocio.
    setOfflineScope({ storeId: STORE_A, userId: "user-1" });
    expect((await flushPendingSales()).synced).toBe(1);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-store-id"]).toBe(STORE_A);
    expect((await getOfflineDb().pendingSales.get(queued.id))?.status).toBe("synced");
  });

  it("keeps the sale pending when the API says it is another business", async () => {
    const queued = await queueSale(saleInput);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({}) }));

    expect((await flushPendingSales()).synced).toBe(0);
    expect((await getOfflineDb().pendingSales.get(queued.id))?.status).toBe("pending");
  });
});

describe("catalog download", () => {
  function pullResponse(ids: string[]) {
    return vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        changes: ids.map((id) => ({
          entity: "product",
          operation: "upsert",
          entity_id: id,
          server_version: 1,
          server_updated_at: "2026-12-21T00:00:00.000Z",
          payload: { id, name: id, price: "1.00", stock: 1, unit: "unidad", qr_code: null },
        })),
        server_time: "2026-12-21T00:00:00.000Z",
      }),
    });
  }

  it("a full download removes products that are not from this business", async () => {
    const db = getOfflineDb();
    await db.products.bulkPut([product("mine"), product("foreign")]);
    const fetchMock = pullResponse(["mine", "new"]);
    vi.stubGlobal("fetch", fetchMock);

    await pullCatalog();

    expect((await db.products.orderBy("id").primaryKeys()).sort()).toEqual(["mine", "new"]);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-store-id"]).toBe(STORE_A);
  });

  it("an incremental download keeps everything else", async () => {
    const db = getOfflineDb();
    await db.products.bulkPut([product("a"), product("b")]);
    await db.meta.put({ key: LAST_PULLED_AT_KEY, value: "2026-12-20T00:00:00.000Z" });
    vi.stubGlobal("fetch", pullResponse(["a"]));

    await pullCatalog();

    expect((await db.products.orderBy("id").primaryKeys()).sort()).toEqual(["a", "b"]);
  });
});
