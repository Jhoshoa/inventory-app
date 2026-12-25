import { createTestDatabase } from "@/test/sqlJsDatabase";
import { createCatalogRepository, type PullProductChange } from "./catalogRepository";
import { migrate, MIGRATIONS } from "./migrations";

const NOW = new Date("2026-12-25T15:00:00Z");

function product(id: string, payload: Record<string, unknown> = {}): PullProductChange {
  return {
    entity: "product",
    operation: "upsert",
    entity_id: id,
    server_updated_at: "2026-12-25T14:00:00Z",
    payload: { id, name: `Producto ${id}`, price: "10.00", stock: 5, min_stock: 2, unit: "unidad", ...payload },
  };
}

async function setup() {
  const db = await createTestDatabase();
  await migrate(db);
  return { db, repo: createCatalogRepository(db, () => NOW) };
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
    const { repo } = await setup();
    await repo.applyPull(
      [product("a", { name: "Azúcar Rubia 1kg", sku: "AZ-1" }), product("b", { name: "Arroz", qr_code: "7790001" })],
      "2026-12-25T14:30:00Z",
      true,
    );

    expect((await repo.search({ query: "azucar" })).map((p) => p.name)).toEqual(["Azúcar Rubia 1kg"]);
    expect((await repo.search({ query: "AZ-1" })).map((p) => p.id)).toEqual(["a"]);
    expect((await repo.findByCode("7790001"))?.id).toBe("b");
    expect(await repo.lastPulledAt()).toBe("2026-12-25T14:30:00Z");
    expect(await repo.lastSyncedAt()).toBe(NOW.toISOString());
  });

  it("% y _ se buscan como texto, no como comodines", async () => {
    const { repo } = await setup();
    await repo.applyPull([product("a", { name: "Descuento 10%" }), product("b", { name: "Descuento 100" })], "t", true);
    expect((await repo.search({ query: "10%" })).map((p) => p.id)).toEqual(["a"]);
  });

  it("actualiza, borra y en la descarga completa quita lo que ya no es de la sucursal", async () => {
    const { repo } = await setup();
    await repo.applyPull([product("a"), product("b"), product("c")], "t1", true);

    await repo.applyPull([product("a", { price: "12.50" }), { ...product("b"), operation: "delete" }], "t2", false);
    expect((await repo.getById("a"))?.price).toBe("12.50");
    expect(await repo.getById("b")).toBeNull();
    expect(await repo.getById("c")).not.toBeNull(); // incremental: lo que no vino se queda

    await repo.applyPull([product("a")], "t3", true);
    expect(await repo.getById("c")).toBeNull(); // completa: lo que no vino se va
  });

  it("calcula el precio con descuento y lo vuelve a calcular al leer si venció", async () => {
    const { repo } = await setup();
    await repo.applyPull(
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

  it("filtra agotados y con poco stock, y los cuenta", async () => {
    const { repo } = await setup();
    await repo.applyPull(
      [product("ok", { stock: 10 }), product("poco", { stock: 2, min_stock: 2 }), product("cero", { stock: 0 }), product("negativo", { stock: -1 })],
      "t",
      true,
    );
    expect((await repo.search({ stock: "out" })).map((p) => p.id).sort()).toEqual(["cero", "negativo"]);
    expect((await repo.search({ stock: "low" })).map((p) => p.id)).toEqual(["poco"]);
    expect(await repo.counts()).toEqual({ total: 4, low: 1, out: 2 });
  });

  it("pagina de a pedazos", async () => {
    const { repo } = await setup();
    await repo.applyPull(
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
    const { db, repo } = await setup();
    await repo.applyPull([product("a")], "t1", true);
    const failing = { ...db, runAsync: async (sql: string, params: (string | number | null)[]) => {
      if (params[0] === "boom") throw new Error("disco lleno");
      return db.runAsync(sql, params);
    } };
    const brokenRepo = createCatalogRepository(failing, () => NOW);

    await expect(brokenRepo.applyPull([product("b"), product("boom")], "t2", false)).rejects.toThrow("disco lleno");

    expect(await repo.getById("b")).toBeNull();
    expect(await repo.lastPulledAt()).toBe("t1");
  });
});
