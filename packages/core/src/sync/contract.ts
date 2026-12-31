import { BRANCH_GONE_MESSAGE, createSyncEngine, HELD_SALE_MESSAGE, LAST_PULLED_AT_KEY, type SyncEngine } from "./engine";
import { accept, createFakeTransport, productChange, result } from "./fakeTransport";
import type { SyncStorage } from "./ports";
import type { CatalogProduct, PendingSale, QueueSaleInput, SyncScope } from "./types";

// Batería de contrato del motor de sync (plan móvil C3). La misma corre con cada base:
// memoria (core), Dexie (web) y SQLite (móvil). Recibe el framework de pruebas para servir
// con vitest y con jest.

interface Matchers {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toMatchObject(expected: object): void;
  toHaveLength(length: number): void;
  toBeUndefined(): void;
  toBeNull(): void;
  not: Omit<Matchers, "not">;
}

export interface ContractTestApi {
  describe(name: string, run: () => void): void;
  it(name: string, run: () => Promise<void>): void;
  beforeEach(run: () => Promise<void> | void): void;
  expect(value: unknown): Matchers;
}

export interface SyncContractHarness {
  /** Base vacía de un negocio. */
  storage: SyncStorage;
  /** Cambia la sesión (negocio, persona, sucursal) que ve el motor y la base. */
  setScope(scope: SyncScope | null): void;
}

const STORE: SyncScope = { storeId: "store-a", userId: "user-1" };
const NOW = new Date("2026-12-25T15:00:00.000Z");

export function product(id: string, overrides: Partial<CatalogProduct> = {}): CatalogProduct {
  return {
    id,
    name: `Producto ${id}`,
    price: "10.00",
    stock: 5,
    unit: "unidad",
    qr_code: null,
    discount_type: null,
    discount_value: "0",
    discount_ends_at: null,
    effective_price: "10.00",
    locations: [],
    sku: null,
    category: null,
    min_stock: 0,
    photo_url: null,
    deleted: false,
    serverUpdatedAt: "2026-12-24T00:00:00.000Z",
    ...overrides,
  };
}

function saleInput(items: Array<[string, number]>): QueueSaleInput {
  return {
    items: items.map(([productId, quantity]) => ({
      product_id: productId,
      product_name: `Producto ${productId}`,
      quantity,
      unit_price: "10.00",
    })),
    paymentMethod: "efectivo",
    customerName: null,
    discountType: null,
    discountValue: "0",
    discountSourceOverride: null,
    totalEstimate: "10.00",
  };
}

export function defineSyncContract(t: ContractTestApi, name: string, makeHarness: () => Promise<SyncContractHarness>) {
  const { describe, it, beforeEach, expect } = t;

  let harness: SyncContractHarness;
  let scope: SyncScope | null;
  let api: ReturnType<typeof createFakeTransport>;
  let engine: SyncEngine;
  let ids = 0;

  const newEngine = () =>
    createSyncEngine({
      storage: harness.storage,
      transport: api.transport,
      getScope: () => scope,
      getDeviceId: () => "device-1",
      newId: () => `sale-${String(++ids).padStart(3, "0")}`,
      now: () => NOW,
    });
  const setScope = (next: SyncScope | null) => {
    scope = next;
    harness.setScope(next);
  };
  const store = () => harness.storage.open();

  describe(`motor de sync · ${name}`, () => {
    beforeEach(async () => {
      ids = 0;
      harness = await makeHarness();
      setScope(STORE);
      api = createFakeTransport();
      engine = newEngine();
    });

    describe("la base (puerto)", () => {
      it("una transacción que falla no deja ningún cambio", async () => {
        const db = await store();
        await db.putProduct(product("p1", { stock: 5 }));
        let failed = false;
        try {
          await db.transaction(async (tx) => {
            await tx.setProductStock("p1", 1);
            await tx.putProduct(product("p2"));
            await tx.setMeta("k", "v");
            throw new Error("a mitad");
          });
        } catch {
          failed = true;
        }
        expect(failed).toBe(true);
        expect((await db.getProduct("p1"))?.stock).toBe(5);
        expect(await db.getProduct("p2")).toBeUndefined();
        expect(await db.getMeta("k")).toBeNull();
      });

      it("guarda el producto completo y lo reemplaza", async () => {
        const db = await store();
        const full = product("p1", {
          discount_type: "percentage",
          discount_value: "10",
          discount_ends_at: "2027-01-01T00:00:00.000Z",
          effective_price: "9.00",
          qr_code: "779",
          locations: [{ label: "Estante A", kind: "storage" }],
        });
        await db.putProduct(full);
        expect(await db.getProduct("p1")).toEqual(full);
        await db.putProduct({ ...full, name: "Nuevo" });
        expect((await db.getProduct("p1"))?.name).toBe("Nuevo");
        expect(await db.countProducts()).toBe(1);
      });

      it("las ventas por estado vienen ordenadas por id; cambiar una que no existe no falla", async () => {
        const db = await store();
        for (const id of ["s-3", "s-1", "s-2"]) {
          await db.addSale({ ...queued(id), status: id === "s-2" ? "conflict" : "pending" });
        }
        expect((await db.salesWithStatus(["pending"])).map((sale) => sale.id)).toEqual(["s-1", "s-3"]);
        expect((await db.salesWithStatus(["pending", "conflict"])).map((sale) => sale.id)).toEqual(["s-1", "s-2", "s-3"]);
        await db.updateSales(["s-1", "no-existe"], { status: "synced", errorMessage: null });
        expect((await db.getSale("s-1"))?.status).toBe("synced");
        expect(await db.getSale("no-existe")).toBeUndefined();
        expect(await db.countSalesWithStatus("pending")).toBe(1);
      });

      it("la venta guardada vuelve igual (ítems, negocio, sucursal, persona)", async () => {
        const db = await store();
        const sale: PendingSale = { ...queued("s-1"), branchId: "branch-1", customer_name: "Ana", discount_type: "fixed" };
        await db.addSale(sale);
        expect(await db.getSale("s-1")).toEqual(sale);
      });
    });

    describe("vender sin conexión", () => {
      it("guarda la venta pendiente con negocio, persona y sucursal, y descuenta el stock", async () => {
        setScope({ ...STORE, branchId: "branch-1" });
        await (await store()).putProduct(product("p1", { stock: 5 }));
        const sale = await engine.queueSale(saleInput([["p1", 2]]));
        expect(sale).toMatchObject({
          id: "sale-001",
          status: "pending",
          storeId: "store-a",
          userId: "user-1",
          branchId: "branch-1",
          createdAt: NOW.toISOString(),
        });
        expect((await (await store()).getSale(sale.id))?.status).toBe("pending");
        expect((await (await store()).getProduct("p1"))?.stock).toBe(3);
      });

      it("el stock local nunca baja de cero y un producto que no está no frena la venta", async () => {
        await (await store()).putProduct(product("p1", { stock: 1 }));
        await engine.queueSale(saleInput([["p1", 3], ["no-esta", 1]]));
        expect((await (await store()).getProduct("p1"))?.stock).toBe(0);
        expect(await (await store()).countSalesWithStatus("pending")).toBe(1);
      });
    });

    describe("enviar las ventas", () => {
      it("marca enviadas las aceptadas y manda quién vendió", async () => {
        await engine.queueSale(saleInput([["p1", 1]]));
        // Entra otra persona antes de que vuelva internet: la venta sigue siendo de user-1.
        setScope({ ...STORE, userId: "user-2" });
        expect(await engine.flushPendingSales()).toEqual({ synced: 1, conflicts: 0, held: 0 });
        expect(api.pushes).toHaveLength(1);
        expect(api.pushes[0]).toMatchObject({ deviceId: "device-1", storeId: "store-a", branchId: null });
        expect(api.pushes[0].changes[0]).toMatchObject({
          client_change_id: "sale-001",
          entity: "sale",
          operation: "create",
          client_created_at: NOW.toISOString(),
          payload: { payment_method: "efectivo", items: [{ product_id: "p1", quantity: 1 }], sold_by_user_id: "user-1" },
        });
        expect((await (await store()).getSale("sale-001"))).toMatchObject({ status: "synced", errorMessage: null });
      });

      it("dos envíos a la vez mandan una sola vez y la venta queda enviada", async () => {
        await engine.queueSale(saleInput([["p1", 1]]));
        const [first, second] = await Promise.all([engine.flushPendingSales(), engine.flushPendingSales()]);
        expect(first).toEqual(second);
        expect(api.pushes).toHaveLength(1);
        expect((await (await store()).getSale("sale-001"))?.status).toBe("synced");
      });

      it("muchas ventas sin enviar van en lotes; si un lote falla, ese queda pendiente y los demás se envían", async () => {
        for (let i = 0; i < 410; i += 1) await engine.queueSale(saleInput([["p1", 1]]));
        let calls = 0;
        api.respondToPush((request) => (++calls === 2 ? { kind: "network" } : accept(request)));

        expect(await engine.flushPendingSales()).toEqual({ synced: 210, conflicts: 0, held: 0 });

        expect(api.pushes.map((push) => push.changes.length)).toEqual([200, 200, 10]);
        const db = await store();
        expect(await db.countSalesWithStatus("pending")).toBe(200);
        expect(await db.countSalesWithStatus("syncing")).toBe(0);
        expect(await engine.flushPendingSales()).toEqual({ synced: 200, conflicts: 0, held: 0 });
      });

      it("un conflicto queda por revisar, sin borrarse", async () => {
        await engine.queueSale(saleInput([["p1", 1]]));
        api.respondToPush((request) => ({
          kind: "ok",
          data: { server_time: "x", results: [result(request.changes[0].client_change_id, "conflict", { code: "conflict", detail: "Sin stock" })] },
        }));
        expect(await engine.flushPendingSales()).toEqual({ synced: 0, conflicts: 1, held: 0 });
        expect(await (await store()).getSale("sale-001")).toMatchObject({ status: "conflict", errorMessage: "Sin stock" });
      });

      it("un rechazo sin detalle queda como rechazado con un mensaje", async () => {
        await engine.queueSale(saleInput([["p1", 1]]));
        api.respondToPush((request) => ({
          kind: "ok",
          data: { server_time: "x", results: [result(request.changes[0].client_change_id, "rejected")] },
        }));
        await engine.flushPendingSales();
        expect(await (await store()).getSale("sale-001")).toMatchObject({
          status: "rejected",
          errorMessage: "No se pudo sincronizar la venta",
        });
      });

      it("un duplicado que el servidor guardó como fallido no se marca enviado", async () => {
        await engine.queueSale(saleInput([["p1", 1]]));
        api.respondToPush((request) => ({
          kind: "ok",
          data: { server_time: "x", results: [result(request.changes[0].client_change_id, "duplicate", { code: "stock", detail: "Falló antes" })] },
        }));
        expect(await engine.flushPendingSales()).toEqual({ synced: 0, conflicts: 1, held: 0 });
        expect((await (await store()).getSale("sale-001"))?.status).toBe("rejected");
      });

      it("sin red o con error del servidor vuelve a pendiente (no se pierde)", async () => {
        await engine.queueSale(saleInput([["p1", 1]]));
        api.respondToPush(() => ({ kind: "network" }));
        expect(await engine.flushPendingSales()).toEqual({ synced: 0, conflicts: 0, held: 0 });
        expect((await (await store()).getSale("sale-001"))?.status).toBe("pending");
        api.respondToPush(() => ({ kind: "http", status: 502, code: null }));
        await engine.flushPendingSales();
        expect((await (await store()).getSale("sale-001"))?.status).toBe("pending");
        api.respondToPush((request) => accept(request));
        expect(await engine.flushPendingSales()).toEqual({ synced: 1, conflicts: 0, held: 0 });
      });

      it("un envío por sucursal, cada uno con la sucursal de sus ventas", async () => {
        setScope({ ...STORE, branchId: "branch-1" });
        await engine.queueSale(saleInput([["p1", 1]]));
        setScope({ ...STORE, branchId: "branch-2" });
        await engine.queueSale(saleInput([["p1", 1]]));
        setScope(STORE);
        await engine.queueSale(saleInput([["p1", 1]]));
        expect(await engine.flushPendingSales()).toEqual({ synced: 3, conflicts: 0, held: 0 });
        expect(api.pushes.map((push) => [push.branchId, push.changes.map((change) => change.entity_id)])).toEqual([
          ["branch-1", ["sale-001"]],
          ["branch-2", ["sale-002"]],
          [null, ["sale-003"]],
        ]);
      });

      it("si la sucursal ya no es de quien envía, sus ventas quedan por revisar y las demás se envían", async () => {
        setScope({ ...STORE, branchId: "branch-gone" });
        await engine.queueSale(saleInput([["p1", 1]]));
        setScope(STORE);
        await engine.queueSale(saleInput([["p1", 1]]));
        api.respondToPush((request) =>
          request.branchId === "branch-gone" ? { kind: "http", status: 409, code: "branch_context_mismatch" } : accept(request),
        );
        expect(await engine.flushPendingSales()).toEqual({ synced: 1, conflicts: 1, held: 0 });
        expect(await (await store()).getSale("sale-001")).toMatchObject({ status: "conflict", errorMessage: BRANCH_GONE_MESSAGE });
        expect((await (await store()).getSale("sale-002"))?.status).toBe("synced");
      });

      it("un 409 sin sucursal se reintenta (no queda por revisar)", async () => {
        await engine.queueSale(saleInput([["p1", 1]]));
        api.respondToPush(() => ({ kind: "http", status: 409, code: "branch_context_mismatch" }));
        await engine.flushPendingSales();
        expect((await (await store()).getSale("sale-001"))?.status).toBe("pending");
      });

      it("solo envía las ventas de este negocio", async () => {
        await (await store()).addSale({ ...queued("ajena"), storeId: "store-b" });
        await (await store()).addSale({ ...queued("vieja"), storeId: undefined });
        await engine.flushPendingSales();
        expect(api.pushes[0].changes.map((change) => change.entity_id)).toEqual(["vieja"]);
        expect((await (await store()).getSale("ajena"))?.status).toBe("pending");
      });

      it("nada que enviar ni en espera: no llama a la API", async () => {
        expect(await engine.flushPendingSales()).toEqual({ synced: 0, conflicts: 0, held: 0 });
        expect(api.pushes).toHaveLength(0);
      });
    });

    describe("ventas en espera (tienda en modo consulta)", () => {
      beforeEach(async () => {
        await (await store()).putProduct(product("p1", { stock: 5 }));
        await engine.queueSale(saleInput([["p1", 2]]));
        api.respondToPush((request) => accept(request, "held"));
        await engine.flushPendingSales();
      });

      it("queda en espera, no como conflicto", async () => {
        expect(await (await store()).getSale("sale-001")).toMatchObject({ status: "held", errorMessage: HELD_SALE_MESSAGE });
        expect(await engine.listConflictedSales()).toHaveLength(0);
      });

      it("se reenvía en cada envío y queda enviada cuando el servidor la aplicó", async () => {
        api.respondToPush((request) => accept(request));
        expect(await engine.flushPendingSales()).toEqual({ synced: 1, conflicts: 0, held: 0 });
        expect(api.pushes).toHaveLength(2);
        expect((await (await store()).getSale("sale-001"))?.status).toBe("synced");
      });

      it("sin red sigue en espera (no vuelve a pendiente)", async () => {
        api.respondToPush(() => ({ kind: "network" }));
        await engine.flushPendingSales();
        expect((await (await store()).getSale("sale-001"))?.status).toBe("held");
      });

      it("no se puede descartar y conserva el stock local", async () => {
        await engine.discardPendingSale("sale-001");
        expect((await (await store()).getSale("sale-001"))?.status).toBe("held");
        expect((await (await store()).getProduct("p1"))?.stock).toBe(3);
      });
    });

    describe("por revisar", () => {
      it("descartar devuelve el stock reservado y borra la venta", async () => {
        await (await store()).putProduct(product("p1", { stock: 5 }));
        await engine.queueSale(saleInput([["p1", 2]]));
        await (await store()).updateSales(["sale-001"], { status: "conflict", errorMessage: "x" });
        await engine.discardPendingSale("sale-001");
        expect(await (await store()).getSale("sale-001")).toBeUndefined();
        expect((await (await store()).getProduct("p1"))?.stock).toBe(5);
      });

      it("descartar una venta que ya no está no hace nada", async () => {
        await engine.discardPendingSale("no-existe");
        expect(await (await store()).countSalesWithStatus("pending")).toBe(0);
      });

      it("lista solo conflictos y rechazos, la más reciente primero", async () => {
        const db = await store();
        await db.addSale({ ...queued("a"), status: "conflict", createdAt: "2026-12-25T10:00:00.000Z" });
        await db.addSale({ ...queued("b"), status: "rejected", createdAt: "2026-12-25T12:00:00.000Z" });
        await db.addSale({ ...queued("c"), status: "pending", createdAt: "2026-12-25T13:00:00.000Z" });
        await db.addSale({ ...queued("d"), status: "synced", createdAt: "2026-12-25T14:00:00.000Z" });
        expect((await engine.listConflictedSales()).map((sale) => sale.id)).toEqual(["b", "a"]);
      });

      it("reintentar limpia el error y la envía", async () => {
        await (await store()).addSale({ ...queued("a"), status: "conflict", errorMessage: "Sin stock" });
        await engine.retryPendingSale("a");
        expect(api.pushes).toHaveLength(1);
        expect(await (await store()).getSale("a")).toMatchObject({ status: "synced", errorMessage: null });
      });

      it("cuenta lo que falta enviar (pendientes + enviando) y lo por revisar", async () => {
        const db = await store();
        await db.addSale({ ...queued("a"), status: "pending" });
        await db.addSale({ ...queued("b"), status: "syncing" });
        await db.addSale({ ...queued("c"), status: "conflict" });
        await db.addSale({ ...queued("d"), status: "synced" });
        expect(await engine.countUnsentSales()).toEqual({ pending: 2, conflicts: 1 });
        setScope(null);
        expect(await engine.countUnsentSales()).toEqual({ pending: 0, conflicts: 0 });
      });
    });

    describe("descargar el catálogo", () => {
      it("la primera vez pide todo, guarda los productos y avanza la marca", async () => {
        setScope({ ...STORE, branchId: "branch-1" });
        api.respondToPull(() => ({
          ok: true,
          data: {
            server_time: "2026-12-25T12:00:00.000Z",
            changes: [
              productChange("p1", {
                discount_type: "percentage",
                discount_value: "10",
                discount_ends_at: "2027-01-31T23:59:59.000Z",
                locations: [{ label: "Estante A", kind: "storage" }, { label: "" }, "raro"],
              }),
              { ...productChange("s1"), entity: "sale" },
            ],
          },
        }));
        expect(await engine.pullCatalog()).toEqual({ ok: true, updated: 1 });
        expect(api.pulls[0]).toMatchObject({ since: "1970-01-01T00:00:00.000Z", storeId: "store-a", branchId: "branch-1", deviceId: "device-1" });
        expect(await (await store()).getProduct("p1")).toMatchObject({
          effective_price: "9.00",
          discount_ends_at: "2027-01-31T23:59:59.000Z",
          locations: [{ label: "Estante A", kind: "storage" }],
          deleted: false,
          serverUpdatedAt: "2026-12-25T11:00:00.000Z",
        });
        expect(await (await store()).getMeta(LAST_PULLED_AT_KEY)).toBe("2026-12-25T12:00:00.000Z");
      });

      it("guarda código, categoría, stock mínimo y foto (el móvil busca y filtra con ellos)", async () => {
        api.respondToPull(() => ({
          ok: true,
          data: {
            server_time: "t",
            changes: [
              productChange("p1", { sku: "AZ-1", category: "Abarrotes", min_stock: 3, photo_url: "https://img/p1.jpg" }),
              productChange("p2", { sku: "", category: null }),
            ],
          },
        }));
        await engine.pullCatalog();
        const db = await store();
        expect(await db.getProduct("p1")).toMatchObject({ sku: "AZ-1", category: "Abarrotes", min_stock: 3, photo_url: "https://img/p1.jpg" });
        expect(await db.getProduct("p2")).toMatchObject({ sku: null, category: null, min_stock: 0, photo_url: null });
      });

      it("después pide desde la marca y borra lo eliminado en el servidor", async () => {
        const db = await store();
        await db.putProduct(product("p1"));
        await db.putProduct(product("p2"));
        await db.setMeta(LAST_PULLED_AT_KEY, "2026-12-24T00:00:00.000Z");
        api.respondToPull(() => ({ ok: true, data: { server_time: "2026-12-25T12:00:00.000Z", changes: [productChange("p1", {}, "delete")] } }));
        expect(await engine.pullCatalog()).toEqual({ ok: true, updated: 1 });
        expect(api.pulls[0].since).toBe("2026-12-24T00:00:00.000Z");
        expect(await db.productIds()).toEqual(["p2"]);
      });

      it("la descarga completa quita lo que no es de este negocio", async () => {
        const db = await store();
        await db.putProduct(product("viejo"));
        api.respondToPull(() => ({ ok: true, data: { server_time: "t", changes: [productChange("p1")] } }));
        await engine.pullCatalog();
        expect(await db.productIds()).toEqual(["p1"]);
      });

      it("sigue descontando lo que el servidor aún no registró (por enviar, por revisar, en espera)", async () => {
        const db = await store();
        await db.addSale({ ...queued("a"), status: "pending", items: [item("p1", 1)] });
        await db.addSale({ ...queued("b"), status: "rejected", items: [item("p1", 2)] });
        await db.addSale({ ...queued("c"), status: "held", items: [item("p2", 1)] });
        // Ya registradas o enviándose: el servidor pudo descontarlas, no se descuentan otra vez.
        await db.addSale({ ...queued("d"), status: "synced", items: [item("p1", 4)] });
        await db.addSale({ ...queued("e"), status: "syncing", items: [item("p3", 1)] });
        // De otro negocio (no debería estar en esta base): no cuenta.
        await db.addSale({ ...queued("f"), status: "pending", storeId: "store-b", items: [item("p1", 1)] });
        api.respondToPull(() => ({
          ok: true,
          data: { server_time: "t", changes: [productChange("p1", { stock: 10 }), productChange("p2", { stock: 0 }), productChange("p3", { stock: 4 })] },
        }));
        await engine.pullCatalog();
        expect((await db.getProduct("p1"))?.stock).toBe(7);
        expect((await db.getProduct("p2"))?.stock).toBe(0);
        expect((await db.getProduct("p3"))?.stock).toBe(4);
      });

      it("descartar una venta rechazada tras descargar deja el stock del servidor (no lo suma dos veces)", async () => {
        const db = await store();
        await db.putProduct(product("p1", { stock: 3 }));
        await engine.queueSale(saleInput([["p1", 2]]));
        api.respondToPush(() => ({
          kind: "ok",
          data: { server_time: "t", results: [result("sale-001", "rejected", { code: "insufficient_stock", detail: "Sin stock" })] },
        }));
        // Entretanto alguien vendió en otro lado: el servidor quedó en 0.
        api.respondToPull(() => ({ ok: true, data: { server_time: "t", changes: [productChange("p1", { stock: 0 })] } }));
        await engine.runFullSync();
        expect((await db.getProduct("p1"))?.stock).toBe(0);
        await engine.discardPendingSale("sale-001");
        expect((await db.getProduct("p1"))?.stock).toBe(0);
      });

      it("descartar tras una venta ya registrada devuelve solo lo de esa venta", async () => {
        const db = await store();
        api.respondToPull(() => ({ ok: true, data: { server_time: "t", changes: [productChange("p1", { stock: 5 })] } }));
        await engine.pullCatalog();
        await engine.queueSale(saleInput([["p1", 1]]));
        await engine.flushPendingSales(); // aceptada: el servidor queda en 4
        await engine.queueSale(saleInput([["p1", 2]]));
        await (await store()).updateSales(["sale-002"], { status: "rejected", errorMessage: "x" });
        expect((await db.getProduct("p1"))?.stock).toBe(2);
        await engine.discardPendingSale("sale-002");
        expect((await db.getProduct("p1"))?.stock).toBe(4);
      });

      it("sin red no cambia nada", async () => {
        await (await store()).putProduct(product("p1"));
        api.respondToPull(() => ({ ok: false }));
        expect(await engine.pullCatalog()).toEqual({ ok: false, updated: 0 });
        expect(await (await store()).productIds()).toEqual(["p1"]);
        expect(await (await store()).getMeta(LAST_PULLED_AT_KEY)).toBeNull();
      });

      it("una sola descarga aunque la pidan dos a la vez", async () => {
        const [a, b] = await Promise.all([engine.pullCatalog(), engine.pullCatalog()]);
        expect(a).toEqual(b);
        expect(api.pulls).toHaveLength(1);
      });

      it("descarga inicial solo si el catálogo está vacío y nunca se descargó", async () => {
        await engine.seedCatalogIfEmpty();
        expect(api.pulls).toHaveLength(1);
        await engine.seedCatalogIfEmpty();
        expect(api.pulls).toHaveLength(1);
      });

      it("sincronizar todo envía primero y después descarga", async () => {
        await engine.queueSale(saleInput([["p1", 1]]));
        const order: string[] = [];
        api.respondToPush((request) => {
          order.push("push");
          return accept(request);
        });
        api.respondToPull(() => {
          order.push("pull");
          return { ok: true, data: { server_time: "t", changes: [] } };
        });
        await engine.runFullSync();
        expect(order).toEqual(["push", "pull"]);
      });
    });
  });
}

function item(productId: string, quantity: number) {
  return { product_id: productId, product_name: `Producto ${productId}`, quantity, unit_price: "10.00" };
}

function queued(id: string): PendingSale {
  return {
    id,
    items: [{ product_id: "p1", product_name: "Producto p1", quantity: 1, unit_price: "10.00" }],
    payment_method: "efectivo",
    customer_name: null,
    discount_type: null,
    discount_value: "0",
    discount_source_override: null,
    totalEstimate: "10.00",
    createdAt: "2026-12-25T10:00:00.000Z",
    status: "pending",
    errorMessage: null,
    storeId: "store-a",
    userId: "user-1",
  };
}
