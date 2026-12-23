import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getOfflineScope,
  LAST_PULLED_AT_KEY,
  offlineDbName,
  openOfflineDb,
  resetOfflineDbForTests,
  setOfflineScope,
  type OfflineProduct,
  type PendingSale,
} from "./db";
import { forgetPreviousUser } from "./deviceData";
import { BRANCH_GONE_MESSAGE, flushPendingSales, pullCatalog, queueSale } from "./syncEngine";

/**
 * Fase 1d (plan de sucursales §7): una base por negocio **y sucursal**, la venta guarda su
 * sucursal y se envía a ella, y lo que quedó en la base por negocio pasa a la de la sucursal.
 */

const STORE = "11111111-1111-4111-8111-111111111111";
const BRANCH = "33333333-3333-4333-8333-333333333333";
const OTHER_BRANCH = "44444444-4444-4444-8444-444444444444";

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
    storeId: STORE,
    userId: "user-1",
    ...extra,
  };
}

/** La base por negocio de la Fase 0, como la dejó la versión anterior. */
async function seedStoreDb(sales: PendingSale[], products: OfflineProduct[] = []) {
  const db = new Dexie(offlineDbName(STORE));
  db.version(1).stores({ products: "id, name, qr_code, deleted", pendingSales: "id, status, createdAt", meta: "key" });
  await db.table("pendingSales").bulkPut(sales);
  await db.table("products").bulkPut(products);
  await db.table("meta").put({ key: LAST_PULLED_AT_KEY, value: "2026-12-20T00:00:00.000Z" });
  db.close();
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

function accepted(init: RequestInit) {
  const body = JSON.parse(String(init.body)) as { changes: Array<{ client_change_id: string }> };
  return {
    ok: true,
    status: 200,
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
}

function headersOf(init: RequestInit): Record<string, string> {
  return init.headers as Record<string, string>;
}

async function wipe() {
  resetOfflineDbForTests();
  for (const name of [offlineDbName(STORE), offlineDbName(STORE, BRANCH), offlineDbName(STORE, OTHER_BRANCH)]) {
    await Dexie.delete(name);
  }
}

beforeEach(async () => {
  await wipe();
  setOfflineScope({ storeId: STORE, branchId: BRANCH, userId: "user-1" });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("base por negocio y sucursal", () => {
  it("names the base with the branch, and without it as before", () => {
    expect(offlineDbName(STORE, BRANCH)).toBe(`tiendastock-${STORE}-${BRANCH}`);
    expect(offlineDbName(STORE)).toBe(`tiendastock-${STORE}`);
    expect(offlineDbName(STORE, null)).toBe(`tiendastock-${STORE}`);
  });

  it("an odd branch id falls back to the store base instead of stopping sales", () => {
    setOfflineScope({ storeId: STORE, branchId: "../otra", userId: "user-1" });
    expect(getOfflineScope()).toEqual({ storeId: STORE, branchId: null, userId: "user-1" });
  });

  it("a sale keeps its branch", async () => {
    const queued = await queueSale(saleInput);
    expect(queued.branchId).toBe(BRANCH);
    const db = await openOfflineDb();
    expect(db.name).toBe(offlineDbName(STORE, BRANCH));
  });
});

describe("pasar la base por negocio a la de la sucursal", () => {
  it("moves unsent sales as they were (no branch guessed) and the catalog, then deletes the old base", async () => {
    await seedStoreDb(
      [sale("s-pending", "pending"), sale("s-conflict", "conflict"), sale("s-syncing", "syncing"), sale("s-done", "synced")],
      [product("p1", 7)],
    );

    const db = await openOfflineDb();
    const moved = await db.pendingSales.toArray();
    expect(moved.map((s) => s.id).sort()).toEqual(["s-conflict", "s-pending", "s-syncing"]);
    // Sin sucursal: la API las registra donde siempre (la Principal).
    expect(moved.every((s) => s.branchId === undefined)).toBe(true);
    expect((await db.pendingSales.get("s-syncing"))?.status).toBe("pending");
    expect((await db.products.get("p1"))?.stock).toBe(7);
    // La marca de la última descarga no se copia: la próxima es completa (stock de la sucursal).
    expect(await db.meta.get(LAST_PULLED_AT_KEY)).toBeUndefined();
    await vi.waitFor(async () => expect(await Dexie.exists(offlineDbName(STORE))).toBe(false));
  });

  it("can run again without duplicating, and picks up a sale an old tab added later", async () => {
    await seedStoreDb([sale("s1", "pending")]);
    await openOfflineDb();
    await vi.waitFor(async () => expect(await Dexie.exists(offlineDbName(STORE))).toBe(false));

    // Una pestaña con la versión anterior guardó otra venta en la base por negocio.
    await seedStoreDb([sale("s2", "pending")]);
    resetOfflineDbForTests();
    const db = await openOfflineDb();
    expect((await db.pendingSales.toArray()).map((s) => s.id).sort()).toEqual(["s1", "s2"]);
  });

  it("does nothing without a branch in the session (old cookie): keeps using the store base", async () => {
    await seedStoreDb([sale("s1", "pending")]);
    setOfflineScope({ storeId: STORE, branchId: null, userId: "user-1" });
    const db = await openOfflineDb();
    expect(db.name).toBe(offlineDbName(STORE));
    expect(await db.pendingSales.count()).toBe(1);
  });
});

describe("envío y descarga por sucursal", () => {
  it("sends each branch's sales with its branch header, and old ones without it", async () => {
    const db = await openOfflineDb();
    await db.pendingSales.bulkAdd([
      sale("a", "pending", { branchId: BRANCH }),
      sale("b", "pending", { branchId: OTHER_BRANCH }),
      sale("c", "pending"),
    ]);
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => accepted(init));
    vi.stubGlobal("fetch", fetchMock);

    const result = await flushPendingSales();
    expect(result.synced).toBe(3);
    const sent = fetchMock.mock.calls.map(([, init]) => ({
      branch: headersOf(init)["x-branch-id"] ?? null,
      ids: (JSON.parse(String(init.body)) as { changes: Array<{ client_change_id: string }> }).changes.map((c) => c.client_change_id),
      store: headersOf(init)["x-store-id"],
    }));
    expect(sent).toEqual(
      expect.arrayContaining([
        { branch: BRANCH, ids: ["a"], store: STORE },
        { branch: OTHER_BRANCH, ids: ["b"], store: STORE },
        { branch: null, ids: ["c"], store: STORE },
      ]),
    );
  });

  it("a branch the person no longer works in leaves its sales to review, never lost", async () => {
    const db = await openOfflineDb();
    await db.pendingSales.bulkAdd([sale("gone", "pending", { branchId: OTHER_BRANCH }), sale("ok", "pending", { branchId: BRANCH })]);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
        if (headersOf(init)["x-branch-id"] === OTHER_BRANCH) {
          return { ok: false, status: 409, json: async () => ({ code: "branch_context_mismatch", detail: "x" }) };
        }
        return accepted(init);
      }),
    );

    const result = await flushPendingSales();
    expect(result).toEqual({ synced: 1, conflicts: 1, held: 0 });
    expect(await db.pendingSales.get("gone")).toMatchObject({ status: "conflict", errorMessage: BRANCH_GONE_MESSAGE });
    expect((await db.pendingSales.get("ok"))?.status).toBe("synced");
  });

  it("any other refusal keeps the sales pending to retry", async () => {
    const db = await openOfflineDb();
    await db.pendingSales.add(sale("x", "pending", { branchId: BRANCH }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ code: "store_context_mismatch" }) }),
    );
    await flushPendingSales();
    expect((await db.pendingSales.get("x"))?.status).toBe("pending");
  });

  it("the catalog download asks for the session branch", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ changes: [], server_time: "2026-12-23T00:00:00.000Z" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await pullCatalog();
    expect(headersOf(fetchMock.mock.calls[0][1])).toMatchObject({ "x-store-id": STORE, "x-branch-id": BRANCH });
  });
});

describe("otra persona en el mismo equipo", () => {
  it("keeps every base of the current store (each branch and the old one) and clears other stores", async () => {
    const otherStore = "tiendastock-99999999-9999-4999-8999-999999999999";
    for (const name of [offlineDbName(STORE), offlineDbName(STORE, BRANCH), otherStore]) {
      const db = new Dexie(name);
      db.version(1).stores({ products: "id, name, qr_code, deleted", pendingSales: "id, status, createdAt", meta: "key" });
      await db.table("products").put(product("p1"));
      db.close();
    }
    vi.spyOn(Storage.prototype, "getItem").mockReturnValue("otra-persona");
    const indexed = indexedDB as IDBFactory & { databases?: () => Promise<IDBDatabaseInfo[]> };
    const original = indexed.databases;
    indexed.databases = async () =>
      [offlineDbName(STORE), offlineDbName(STORE, BRANCH), otherStore].map((name) => ({ name, version: 1 }));
    try {
      expect(await forgetPreviousUser("user-1", STORE)).toBe(true);
    } finally {
      indexed.databases = original;
    }
    expect(await Dexie.exists(offlineDbName(STORE, BRANCH))).toBe(true);
    expect(await Dexie.exists(offlineDbName(STORE))).toBe(true);
    expect(await Dexie.exists(otherStore)).toBe(false);
  });
});
