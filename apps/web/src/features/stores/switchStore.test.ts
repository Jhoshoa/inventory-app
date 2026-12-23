import { afterEach, describe, expect, it, vi } from "vitest";
import { OFFLINE_SWITCH_MESSAGE, switchStore, unsentWarning } from "./switchStore";

vi.mock("@/lib/offline/deviceData", () => ({ forgetPagesOfThisStore: vi.fn(async () => undefined) }));
vi.mock("@/lib/offline/syncEngine", () => ({
  countUnsentSales: vi.fn(async () => ({ pending: 0, conflicts: 0 })),
  flushPendingSales: vi.fn(async () => ({ synced: 0, conflicts: 0, held: 0 })),
}));

describe("unsentWarning", () => {
  it("no avisa si no queda nada", () => {
    expect(unsentWarning({ pending: 0, conflicts: 0 }, "Tienda A")).toBeNull();
  });

  it("dice cuántas quedan y que se envían al volver", () => {
    expect(unsentWarning({ pending: 2, conflicts: 1 }, "Tienda A")).toBe(
      "Tienes 2 ventas sin enviar y 1 por revisar en Tienda A. Quedan guardadas en este equipo: las sin enviar se envían cuando vuelvas a Tienda A.",
    );
    expect(unsentWarning({ pending: 1, conflicts: 0 }, "X")).toBe(
      "Tienes 1 venta sin enviar en X. Quedan guardadas en este equipo y se envían cuando vuelvas a X.",
    );
    // Por revisar no "se envía": se revisa al volver.
    expect(unsentWarning({ pending: 0, conflicts: 1 }, "X")).toBe(
      "Tienes 1 venta por revisar en X. Quedan guardadas en este equipo; las verás cuando vuelvas a X.",
    );
  });
});

describe("switchStore", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sin internet no intenta cambiar", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await switchStore("s")).toEqual({ ok: false, message: OFFLINE_SWITCH_MESSAGE });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("muestra el motivo cuando la API no deja", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "Ya no tienes acceso a esa tienda" }), { status: 403 })));
    expect(await switchStore("s")).toEqual({ ok: false, message: "Ya no tienes acceso a esa tienda" });
  });
});
