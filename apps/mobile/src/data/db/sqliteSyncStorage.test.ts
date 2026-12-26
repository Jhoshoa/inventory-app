import { createMemorySyncStorage, defineSyncContract, product, type ContractTestApi } from "@inventory/core/sync/testing";
import { createTestDatabase } from "@/test/sqlJsDatabase";
import { migrate, MIGRATIONS } from "./migrations";
import { createSqliteSyncStore } from "./sqliteSyncStorage";

// La misma batería del motor que corre el core en memoria y la web con Dexie, con SQLite
// real (sql.js) y las migraciones del teléfono.
defineSyncContract({ describe, it, beforeEach, expect } as unknown as ContractTestApi, "SQLite", async () => {
  const db = await createTestDatabase();
  await migrate(db);
  const store = createSqliteSyncStore(db);
  return { storage: { open: async () => store }, setScope: () => {} };
});

describe("base SQLite del sync", () => {
  async function setup() {
    const db = await createTestDatabase();
    await migrate(db);
    return { db, store: createSqliteSyncStore(db) };
  }

  it("una escritura que llega durante una transacción que falla no se pierde con el rollback", async () => {
    const { store } = await setup();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const inside = new Promise<void>((resolve) => (entered = resolve));
    const failing = store
      .transaction(async (tx) => {
        await tx.putProduct(product("del-sync"));
        entered();
        await gate; // la descarga sigue abierta...
        throw new Error("se cortó la red");
      })
      .catch(() => "falló");
    await inside;
    // ...y mientras tanto se guarda una venta (otra parte de la app).
    const sale = store.addSale({
      id: "s-1",
      items: [],
      payment_method: "efectivo",
      customer_name: null,
      discount_type: null,
      discount_value: "0",
      discount_source_override: null,
      totalEstimate: "10.00",
      createdAt: "2026-12-25T15:00:00.000Z",
      status: "pending",
      errorMessage: null,
    });
    release();
    expect(await failing).toBe("falló");
    await sale;
    expect(await store.getProduct("del-sync")).toBeUndefined();
    expect((await store.getSale("s-1"))?.status).toBe("pending");
  });

  it("guarda lo mismo que la base en memoria del core (sin perder campos)", async () => {
    const { store } = await setup();
    const memory = await createMemorySyncStorage().open();
    const full = product("p1", { sku: "AZ-1", category: "Abarrotes", min_stock: 2, photo_url: "https://img/p1.jpg", qr_code: "779" });
    await store.putProduct(full);
    await memory.putProduct(full);
    expect(await store.getProduct("p1")).toEqual(await memory.getProduct("p1"));
  });

  it("borra muchos productos de una vez (más que el límite de parámetros de SQLite)", async () => {
    const { store } = await setup();
    const ids = Array.from({ length: 1200 }, (_, i) => `p${i}`);
    await store.transaction(async (tx) => {
      for (const id of ids) await tx.putProduct(product(id));
    });
    await store.deleteProducts(ids.slice(0, 1100));
    expect(await store.countProducts()).toBe(100);
  });

  it("la migración 2 conserva la marca de la descarga (no se baja todo de nuevo)", async () => {
    const db = await createTestDatabase();
    await db.execAsync(MIGRATIONS[0]);
    await db.execAsync("PRAGMA user_version = 1");
    await db.runAsync("INSERT INTO meta (key, value) VALUES ('last_pulled_at', '2026-12-24T10:00:00Z')", []);
    await migrate(db);
    const store = createSqliteSyncStore(db);
    expect(await store.getMeta("lastPulledAt")).toBe("2026-12-24T10:00:00Z");
    expect(await store.getMeta("last_pulled_at")).toBeNull();
  });
});
