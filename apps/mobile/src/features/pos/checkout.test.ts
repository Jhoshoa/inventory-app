import type { CartItem } from "@inventory/core/pos";
import { createSyncEngine } from "@inventory/core/sync";
import { accept, createFakeTransport, product, result } from "@inventory/core/sync/testing";
import { migrate } from "@/data/db/migrations";
import { createSqliteSyncStore } from "@/data/db/sqliteSyncStorage";
import { createTestDatabase } from "@/test/sqlJsDatabase";
import { completeSale } from "./checkout";

const item = (id: string, quantity: number, price = "10.00"): CartItem => ({
  product: { id, name: `Producto ${id}`, price, stock: 5, unit: "unidad", qr_code: null, discount_type: null, discount_value: "0", effective_price: price },
  quantity,
});

/** El cobro con el motor real del core y SQLite (sql.js); la API es de mentira. */
async function setup() {
  const db = await createTestDatabase();
  await migrate(db);
  const store = createSqliteSyncStore(db);
  await store.putProduct(product("p1", { stock: 5 }));
  const api = createFakeTransport();
  let ids = 0;
  const engine = createSyncEngine({
    storage: { open: async () => store },
    transport: api.transport,
    getScope: () => ({ storeId: "store-a", userId: "user-1", branchId: "branch-1" }),
    getDeviceId: () => "device-1",
    newId: () => `sale-${++ids}`,
  });
  const deps = {
    queueSale: engine.queueSale,
    flushNow: async () => void (await engine.flushPendingSales()),
    getSale: (id: string) => store.getSale(id),
    discardSale: engine.discardPendingSale,
  };
  return { api, store, deps };
}

describe("cobrar", () => {
  it("con red: queda registrada y el stock local baja", async () => {
    const { api, store, deps } = await setup();
    const outcome = await completeSale(deps, { items: [item("p1", 2)], paymentMethod: "efectivo", customerName: "  Ana " });
    expect(outcome.kind).toBe("registered");
    expect(api.pushes[0]).toMatchObject({ storeId: "store-a", branchId: "branch-1" });
    expect(api.pushes[0].changes[0].payload).toMatchObject({
      payment_method: "efectivo",
      customer_name: "Ana",
      items: [{ product_id: "p1", quantity: 2 }],
      sold_by_user_id: "user-1",
    });
    expect((await store.getProduct("p1"))?.stock).toBe(3);
  });

  it("sin red: queda guardada en el teléfono, pendiente, con el stock descontado", async () => {
    const { api, store, deps } = await setup();
    api.respondToPush(() => ({ kind: "network" }));
    const outcome = await completeSale(deps, { items: [item("p1", 1)], paymentMethod: "qr", customerName: "" });
    expect(outcome).toMatchObject({ kind: "saved", sale: { status: "pending", payment_method: "qr", customer_name: null } });
    expect((await store.getProduct("p1"))?.stock).toBe(4);
    expect(await store.countSalesWithStatus("pending")).toBe(1);
  });

  it("si el servidor no la acepta (stock): no queda nada y vuelve el stock", async () => {
    const { api, store, deps } = await setup();
    api.respondToPush((request) => ({
      kind: "ok",
      data: { server_time: "t", results: request.changes.map((change) => result(change.client_change_id, "rejected", { code: "stock", detail: "Stock insuficiente: 1 < 2" })) },
    }));
    const outcome = await completeSale(deps, { items: [item("p1", 2)], paymentMethod: "efectivo", customerName: "" });
    expect(outcome).toEqual({ kind: "rejected", message: "Stock insuficiente: 1 < 2" });
    expect((await store.getProduct("p1"))?.stock).toBe(5);
    expect(await store.salesWithStatus(["pending", "conflict", "rejected", "synced"])).toHaveLength(0);
  });

  it("tienda en consulta: el servidor la guarda en espera", async () => {
    const { api, deps } = await setup();
    api.respondToPush((request) => accept(request, "held"));
    expect((await completeSale(deps, { items: [item("p1", 1)], paymentMethod: "efectivo", customerName: "" })).kind).toBe("held");
  });

  it("si ya corría un envío sin esta venta, la manda en el siguiente", async () => {
    const { store, deps } = await setup();
    let calls = 0;
    const flushNow = async () => {
      calls += 1;
      if (calls > 1) await deps.flushNow(); // el primero era el envío que ya estaba en curso
    };
    const outcome = await completeSale({ ...deps, flushNow }, { items: [item("p1", 1)], paymentMethod: "efectivo", customerName: "" });
    expect(calls).toBe(2);
    expect(outcome.kind).toBe("registered");
    expect(await store.countSalesWithStatus("synced")).toBe(1);
  });

  it("si el envío falla con un error raro, la venta no se pierde", async () => {
    const { store, deps } = await setup();
    const outcome = await completeSale(
      { ...deps, flushNow: async () => Promise.reject(new Error("raro")) },
      { items: [item("p1", 1)], paymentMethod: "efectivo", customerName: "" },
    );
    expect(outcome.kind).toBe("saved");
    expect(await store.countSalesWithStatus("pending")).toBe(1);
  });
});
