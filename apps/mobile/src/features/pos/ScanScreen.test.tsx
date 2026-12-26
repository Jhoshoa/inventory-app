import { useSession } from "@/session/sessionStore";
import type { CatalogProduct } from "@/data/db/catalogRepository";
import { usePosCart } from "./cartStore";
import { addScannedCode } from "./ScanScreen";

jest.mock("expo-camera", () => ({ CameraView: () => null, useCameraPermissions: () => [null, jest.fn()] }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn() }) }));
const mockCatalog = new Map<string, CatalogProduct>();
jest.mock("@/data/db/database", () => ({
  openCatalog: jest.fn(async () => ({ findByCode: async (code: string) => mockCatalog.get(code) ?? null })),
}));

const product = (id: string, stock: number): CatalogProduct => ({
  id,
  name: `Producto ${id}`,
  price: "10.00",
  effectivePrice: "9.00",
  discountType: "fixed",
  discountValue: "1",
  discountEndsAt: null,
  stock,
  minStock: 0,
  unit: "unidad",
  sku: null,
  qrCode: `779${id}`,
  category: null,
  photoUrl: null,
  locations: [{ label: "Estante A", kind: "storage" }],
});

describe("escanear en Vender", () => {
  beforeEach(() => {
    useSession.setState({ user: { id: "u1", email: "a@b.test", store_id: "store-a" } });
    usePosCart.setState({ items: [] });
    mockCatalog.clear();
    mockCatalog.set("7791", product("1", 2));
    mockCatalog.set("7790", product("0", 0));
  });

  it("cada lectura suma una unidad, con el precio con descuento, hasta el stock", async () => {
    expect(await addScannedCode("7791")).toEqual({ tone: "ok", text: "Producto 1 · 1 en la venta" });
    expect(await addScannedCode("7791")).toEqual({ tone: "ok", text: "Producto 1 · 2 en la venta" });
    expect(await addScannedCode("7791")).toEqual({ tone: "error", text: "Producto 1: ya llevas todo el stock (2)" });
    expect(usePosCart.getState().items).toEqual([
      { product: expect.objectContaining({ id: "1", effective_price: "9.00", locations: [{ label: "Estante A", kind: "storage" }] }), quantity: 2 },
    ]);
  });

  it("agotado o código desconocido: lo dice y no agrega", async () => {
    expect(await addScannedCode("7790")).toEqual({ tone: "error", text: "Producto 0: agotado" });
    expect(await addScannedCode("000")).toEqual({ tone: "error", text: "No hay ningún producto con el código 000" });
    expect(usePosCart.getState().items).toHaveLength(0);
  });
});
