import { createSyncEngine, LAST_PULLED_AT_KEY, type SyncPullChange } from "@inventory/core/sync";
import { createFakeTransport } from "@inventory/core/sync/testing";
import { createTestDatabase } from "@/test/sqlJsDatabase";
import { createCatalogRepository } from "./catalogRepository";
import { migrate, MIGRATIONS } from "./migrations";
import { createSqliteSyncStore } from "./sqliteSyncStorage";

const NOW = new Date("2026-12-25T15:00:00Z");

function product(id: string, payload: Record<string, unknown> = {}): SyncPullChange {
  return {
    entity: "product",
    operation: "upsert",
    entity_id: id,
    server_version: 1,
    server_updated_at: "2026-12-25T14:00:00Z",
    payload: { id, name: `Producto ${id}`, price: "10.00", stock: 5, min_stock: 2, unit: "unidad", qr_code: null, ...payload },
  };
}

/** El catálogo se llena como en el teléfono: el motor del core baja y guarda en SQLite. */
async function setup() {
  const db = await createTestDatabase();
  await migrate(db);
  const store = createSqliteSyncStore(db);
  const api = createFakeTransport();
  const engine = createSyncEngine({
    storage: { open: async () => store },
    transport: api.transport,
    getScope: () => ({ storeId: "store-a", userId: "user-1" }),
    getDeviceId: () => "device-1",
    newId: () => "sale-1",
    now: () => NOW,
  });
  const repo = createCatalogRepository(db, () => NOW);
  /** Una respuesta de /sync/pull; `full` = primera descarga (trae todo). */
  async function applyPull(changes: SyncPullChange[], serverTime: string, full: boolean) {
    // El motor hace la descarga completa cuando no hay marca.
    if (full) await db.runAsync("DELETE FROM meta WHERE key = ?", [LAST_PULLED_AT_KEY]);
    else if ((await store.getMeta(LAST_PULLED_AT_KEY)) === null) await store.setMeta(LAST_PULLED_AT_KEY, "2026-01-01T00:00:00Z");
    api.respondToPull(() => ({ ok: true, data: { changes, server_time: serverTime } }));
    return engine.pullCatalog();
  }
  return { db, store, repo, applyPull, lastPulledAt: () => store.getMeta(LAST_PULLED_AT_KEY) };
}

describe("migraciones", () => {
  it("se aplican una vez y dejan la versión al día", async () => {
    const db = await createTestDatabase();
    expect(await migrate(db)).toBe(MIGRATIONS.length);
    expect(await migrate(db)).toBe(MIGRATIONS.length); // abrir de nuevo no falla
    expect(await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version", [])).toEqual({ user_version: MIGRATIONS.length });
  });
});

describe("catálogo local", () => {
  it("guarda lo que baja el sync y lo encuentra sin importar tildes ni mayúsculas", async () => {
    const { repo, applyPull, lastPulledAt } = await setup();
    await applyPull(
      [product("a", { name: "Azúcar Rubia 1kg", sku: "AZ-1" }), product("b", { name: "Arroz", qr_code: "7790001" })],
      "2026-12-25T14:30:00Z",
      true,
    );

    expect((await repo.search({ query: "azucar" })).map((p) => p.name)).toEqual(["Azúcar Rubia 1kg"]);
    expect((await repo.search({ query: "AZ-1" })).map((p) => p.id)).toEqual(["a"]);
    expect((await repo.findByCode("7790001"))?.id).toBe("b");
    expect(await lastPulledAt()).toBe("2026-12-25T14:30:00Z");
  });

  it("un código leído con Bloq Mayús o con el teclado en otro idioma igual se encuentra", async () => {
    const { repo, applyPull } = await setup();
    await applyPull([product("a", { name: "Pan", sku: "PAN-01", qr_code: "PAN-01" })], "2026-12-25T14:30:00Z", true);

    expect((await repo.findByCode("pan-01"))?.id).toBe("a");
    expect((await repo.findByCode("PAN'01"))?.id).toBe("a");
    expect((await repo.findByCode(" pan/01\r"))?.id).toBe("a");
    expect(await repo.findByCode("PAN-02")).toBeNull();
  });

  it("% y _ se buscan como texto, no como comodines", async () => {
    const { repo, applyPull } = await setup();
    await applyPull([product("a", { name: "Descuento 10%" }), product("b", { name: "Descuento 100" })], "t", true);
    expect((await repo.search({ query: "10%" })).map((p) => p.id)).toEqual(["a"]);
  });

  it("actualiza, borra y en la descarga completa quita lo que ya no es de la sucursal", async () => {
    const { repo, applyPull } = await setup();
    await applyPull([product("a"), product("b"), product("c")], "t1", true);

    await applyPull([product("a", { price: "12.50" }), { ...product("b"), operation: "delete" }], "t2", false);
    expect((await repo.getById("a"))?.price).toBe("12.50");
    expect(await repo.getById("b")).toBeNull();
    expect(await repo.getById("c")).not.toBeNull(); // incremental: lo que no vino se queda

    await applyPull([product("a")], "t3", true);
    expect(await repo.getById("c")).toBeNull(); // completa: lo que no vino se va
  });

  it("calcula el precio con descuento y lo vuelve a calcular al leer si venció", async () => {
    const { repo, applyPull } = await setup();
    await applyPull(
      [
        product("vigente", { discount_type: "percentage", discount_value: "10", discount_ends_at: "2026-12-31T00:00:00Z" }),
        product("vencido", { discount_type: "fixed", discount_value: "3", discount_ends_at: "2026-12-01T00:00:00Z" }),
      ],
      "t",
      true,
    );
    expect((await repo.getById("vigente"))?.effectivePrice).toBe("9.00");
    expect((await repo.getById("vencido"))?.effectivePrice).toBe("10.00");
  });

  it("Con descuento: solo los vigentes (sin fin o que todavía no terminaron), y los cuenta", async () => {
    const { repo, applyPull } = await setup();
    await applyPull(
      [
        product("hasta", { discount_type: "percentage", discount_value: "10", discount_ends_at: "2026-12-31T00:00:00Z" }),
        product("siempre", { discount_type: "fixed", discount_value: "2", discount_ends_at: null }),
        product("termino", { discount_type: "fixed", discount_value: "3", discount_ends_at: "2026-12-25T14:59:00+00:00" }),
        product("cero", { discount_type: "percentage", discount_value: "0" }),
        product("sin"),
      ],
      "t",
      true,
    );
    expect((await repo.search({ stock: "discount" })).map((p) => p.id).sort()).toEqual(["hasta", "siempre"]);
    expect((await repo.counts()).discount).toBe(2);
  });

  it("filtra agotados y con poco stock, y los cuenta", async () => {
    const { repo, applyPull } = await setup();
    await applyPull(
      [product("ok", { stock: 10 }), product("poco", { stock: 2, min_stock: 2 }), product("cero", { stock: 0 }), product("negativo", { stock: -1 })],
      "t",
      true,
    );
    expect((await repo.search({ stock: "out" })).map((p) => p.id).sort()).toEqual(["cero", "negativo"]);
    expect((await repo.search({ stock: "low" })).map((p) => p.id)).toEqual(["poco"]);
    expect(await repo.counts()).toEqual({ total: 4, low: 1, out: 2, discount: 0 });
  });

  it("Disponible, Por vencer (con los ids de la API) y categoría, como la web", async () => {
    const { repo, applyPull } = await setup();
    await applyPull(
      [
        product("leche", { name: "Leche", stock: 4, category: "Lácteos" }),
        product("yogur", { name: "Yogur", stock: 0, category: "Lácteos" }),
        product("pan", { name: "Pan", stock: 9, category: "Panadería" }),
      ],
      "t",
      true,
    );
    expect((await repo.search({ stock: "available" })).map((p) => p.id)).toEqual(["leche", "pan"]);
    expect((await repo.search({ stock: "expiring", ids: ["yogur", "pan"] })).map((p) => p.id)).toEqual(["pan", "yogur"]);
    // Sin ids (sin internet o sin vencimientos) no muestra todo por error.
    expect(await repo.search({ stock: "expiring" })).toEqual([]);
    expect((await repo.search({ category: "Lácteos" })).map((p) => p.id)).toEqual(["leche", "yogur"]);
    expect((await repo.search({ category: "Lácteos", stock: "available" })).map((p) => p.id)).toEqual(["leche"]);
    expect(await repo.categories()).toEqual(["Lácteos", "Panadería"]);
  });

  it("ordena por nombre, stock, precio y actualizado, en los dos sentidos", async () => {
    const { repo, applyPull } = await setup();
    await applyPull(
      [
        { ...product("a", { name: "Arroz", stock: 5, price: "9.50" }), server_updated_at: "2026-12-20T10:00:00Z" },
        { ...product("b", { name: "Café", stock: 1, price: "30.00" }), server_updated_at: "2026-12-24T10:00:00Z" },
        { ...product("c", { name: "Banana", stock: 5, price: "100.00" }), server_updated_at: "2026-12-22T10:00:00Z" },
      ],
      "t",
      true,
    );
    const ids = async (sort: "name" | "stock" | "price" | "updated_at", direction: "asc" | "desc") =>
      (await repo.search({ sort, direction })).map((p) => p.id);
    expect(await ids("name", "asc")).toEqual(["a", "c", "b"]);
    expect(await ids("name", "desc")).toEqual(["b", "c", "a"]);
    // El mismo stock se desempata por nombre.
    expect(await ids("stock", "asc")).toEqual(["b", "a", "c"]);
    expect(await ids("stock", "desc")).toEqual(["a", "c", "b"]);
    // Precio como número: 100 va después de 30, no antes.
    expect(await ids("price", "asc")).toEqual(["a", "b", "c"]);
    expect(await ids("updated_at", "desc")).toEqual(["b", "c", "a"]);
  });

  it("pagina de a pedazos", async () => {
    const { repo, applyPull } = await setup();
    await applyPull(
      Array.from({ length: 7 }, (_, i) => product(`p${i}`, { name: `Item ${i}` })),
      "t",
      true,
    );
    const first = await repo.search({ limit: 5, offset: 0 });
    const second = await repo.search({ limit: 5, offset: 5 });
    expect(first).toHaveLength(5);
    expect(second.map((p) => p.name)).toEqual(["Item 5", "Item 6"]);
  });

  it("si algo falla a la mitad no queda nada guardado ni se adelanta la fecha del sync", async () => {
    const { db, repo, applyPull, lastPulledAt } = await setup();
    await applyPull([product("a")], "t1", true);
    const original = db.runAsync.bind(db);
    db.runAsync = async (sql, params) => {
      if (params[0] === "boom") throw new Error("disco lleno");
      return original(sql, params);
    };

    await expect(applyPull([product("b"), product("boom")], "t2", false)).rejects.toThrow("disco lleno");

    db.runAsync = original;
    expect(await repo.getById("b")).toBeNull();
    expect(await lastPulledAt()).toBe("t1");
  });
});
