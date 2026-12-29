import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Alert } from "react-native";
import { photoFormData, saveProductRequest } from "@/data/queries/products";
import { useSession } from "@/session/sessionStore";
import { photoTargetSize } from "./photo";
import { ProductDetailScreen } from "./ProductDetailScreen";
import { ProductFormGate } from "./ProductFormGate";
import { ProductFormScreen } from "./ProductFormScreen";
import { addLocation, pickedFromProduct, removeLocation, sameLocations, toggleLocationKind } from "./LocationPicker";
import { fromApiProduct } from "./productView";
import { StockAdjustScreen, stockAfter } from "./StockAdjustScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  // El botón "⋯" del detalle va en la barra de arriba: se muestra para poder tocarlo.
  Stack: { Screen: ({ options }: { options?: { headerRight?: () => unknown } }) => (options?.headerRight ? options.headerRight() : null) },
}));
jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));
jest.mock("@/data/sync/syncEngine", () => ({ syncNow: jest.fn(), useSyncStatus: () => 0 }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: jest.fn(() => true) }));
jest.mock("./useCatalog", () => ({ useCatalogProduct: jest.fn(() => ({ data: undefined, isPending: false })) }));
jest.mock("./photo", () => ({ ...jest.requireActual("./photo"), pickProductPhoto: jest.fn() }));
jest.mock("expo-image-picker", () => ({}));
jest.mock("expo-image-manipulator", () => ({ ImageManipulator: {}, SaveFormat: { JPEG: "jpeg" } }));
jest.mock("expo-image", () => ({ Image: () => null }));
// El File de expo-file-system lee el archivo local; acá basta un Blob con la uri como contenido.
jest.mock("expo-file-system", () => ({ File: jest.fn((uri: string) => new Blob([uri], { type: "image/jpeg" })) }));
jest.mock("expo-camera", () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: true }, jest.fn()] }));
jest.mock("@react-native-community/datetimepicker", () => ({ __esModule: true, default: () => null, DateTimePickerAndroid: { open: jest.fn() } }));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const { syncNow } = jest.requireMock("@/data/sync/syncEngine") as { syncNow: jest.Mock };
const { useIsOnline } = jest.requireMock("@/features/sync/useConnection") as { useIsOnline: jest.Mock };
const { useCatalogProduct } = jest.requireMock("./useCatalog") as { useCatalogProduct: jest.Mock };
const { pickProductPhoto } = jest.requireMock("./photo") as { pickProductPhoto: jest.Mock };
const { File: MockFile } = jest.requireMock("expo-file-system") as { File: jest.Mock };

const product = {
  id: "p1",
  name: "Salteña",
  price: "14.50",
  stock: 8,
  category_id: null,
  category: null,
  qr_code: "QR-SAL",
  photo_url: null,
  min_stock: 2,
  unit: "unidad",
  sku: "SAL",
  cost_price: "9.00",
  is_active: true,
  version: 3,
  discount_type: null,
  discount_value: "0",
  discount_ends_at: null,
  effective_price: "14.50",
  locations: [],
};

const calls: { path: string; method?: string; body?: unknown }[] = [];
let failNext: { status: number; message: string } | null = null;
// Política de descuentos de la tienda (GET /store); null = el pedido falla y el formulario no filtra.
let storeSettings: Record<string, unknown> | null = null;
let categories: Record<string, unknown>[] = [];
let storeLocations: Record<string, unknown>[] = [];
let failLocations = false;
// GET /products/next-sku; null = el pedido falla (sin aviso de SKU sin categoría).
let genericSku: string | null = null;
const getPaths: string[] = [];

function fakeApi(path: string, options: { method?: string; body?: unknown } = {}) {
  if (options.method && options.method !== "GET") {
    calls.push({ path, method: options.method, body: options.body });
    if (failNext) {
      const { ApiError } = jest.requireActual("@/data/api/errors");
      const error = new ApiError(failNext.message, failNext.status, "http");
      failNext = null;
      return Promise.reject(error);
    }
    if (path === "/products") return Promise.resolve({ ...product, id: "p-new" });
    if (path === "/product-categories") {
      const body = options.body as { name: string; sku_prefix: string };
      return Promise.resolve({ id: "c-new", name: body.name, sku_prefix: body.sku_prefix, next_sku_number: 1, is_active: true });
    }
    if (path === "/store-locations") return Promise.resolve({ id: "l-new", zone: "Heladera", shelf: null, level: null, label: "Heladera", product_count: 0 });
    if (path.endsWith("/locations")) {
      if (failLocations) {
        const { ApiError } = jest.requireActual("@/data/api/errors");
        return Promise.reject(new ApiError("Lugar no encontrado", 404, "http"));
      }
      return Promise.resolve([]);
    }
    return Promise.resolve(product);
  }
  getPaths.push(path);
  if (path === "/products/next-sku" && genericSku) return Promise.resolve({ sku: genericSku });
  if (path === "/products/p1") return Promise.resolve(product);
  if (path === "/products/p1/batches")
    return Promise.resolve({
      items: [{ id: "b1", product_id: "p1", expires_on: "2027-01-10", alert_days: 5, quantity_initial: 5, quantity_remaining: 5, created_at: "", days_left: 16, status: "ok", product_name: null, product_unit: null }],
      untracked_quantity: 3,
      today: "2026-12-25",
    });
  if (path === "/products/p1/stock-movements")
    return Promise.resolve({
      items: [{ id: "m1", product_id: "p1", sale_id: null, movement_type: "manual_adjustment", quantity_delta: -1, stock_after: 8, reason: "Roto o dañado", device_id: null, created_at: "2026-12-25T15:00:00Z" }],
      total: 1,
      limit: 10,
      offset: 0,
    });
  if (path === "/store" && storeSettings) return Promise.resolve(storeSettings);
  if (path === "/product-categories") return Promise.resolve({ items: categories });
  if (path === "/store-locations") return Promise.resolve({ items: storeLocations });
  return Promise.reject(new Error(`sin respuesta para ${path}`));
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function signIn(role: string, extra: Record<string, unknown> = {}) {
  useSession.setState({
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "store-a", store_name: "Tienda Ana", currency: "BOB", locale: "es-BO", country: "BO", ...extra },
  });
}

beforeEach(() => {
  calls.length = 0;
  failNext = null;
  storeSettings = null;
  categories = [{ id: "c1", name: "Comida", sku_prefix: null, next_sku_number: 1, is_active: true }];
  storeLocations = [];
  failLocations = false;
  genericSku = null;
  getPaths.length = 0;
  mockParams = {};
  jest.clearAllMocks();
  useIsOnline.mockReturnValue(true);
  useCatalogProduct.mockReturnValue({ data: undefined, isPending: false });
  api.request.mockImplementation(fakeApi);
});

describe("reglas sin pantalla", () => {
  it("el pedido de crear y de editar usa las mismas reglas que la web", () => {
    const values = { ...jest.requireActual("@inventory/core/products").productToFormValues(), name: "Té", price: "5,50", stock: "3" };
    expect(saveProductRequest({ mode: "create", values, currencyDecimals: 2 })).toMatchObject({ path: "/products", method: "POST", body: { name: "Té", price: "5.50", stock: 3 } });
    const edit = saveProductRequest({ mode: "edit", productId: "p1", values, currencyDecimals: 2 });
    expect(edit).toMatchObject({ path: "/products/p1", method: "PATCH" });
    expect(edit.body).not.toHaveProperty("stock");
  });

  it("la foto se achica solo si es grande y va como 'file' con la versión", () => {
    expect(photoTargetSize(4000, 3000)).toEqual({ width: 1200 });
    expect(photoTargetSize(3000, 4000)).toEqual({ height: 1200 });
    expect(photoTargetSize(800, 600)).toBeNull();
    // En Node, FormData no es el de React Native: se revisa qué campos lleva.
    const form = photoFormData({ uri: "file:///a.jpg", mimeType: "image/jpeg", name: "producto.jpg" }, 3);
    // Va como File de expo-file-system: el fetch de Expo no acepta el objeto { uri, type, name }.
    expect(MockFile).toHaveBeenCalledWith("file:///a.jpg");
    expect((form.get("file") as Blob).type).toBe("image/jpeg");
    expect(form.get("version")).toBe("3");
    expect(photoFormData({ uri: "file:///a.jpg", mimeType: "image/jpeg", name: "p.jpg" }).has("version")).toBe(false);
  });

  it("stock después del ajuste y el producto de la API con la forma del catálogo", () => {
    expect(stockAfter(8, "add", "5")).toBe(13);
    expect(stockAfter(8, "remove", "10")).toBe(-2);
    expect(stockAfter(8, "remove", "")).toBeNull();
    expect(fromApiProduct(product)).toMatchObject({ effectivePrice: "14.50", minStock: 2, qrCode: "QR-SAL", photoUrl: null });
  });
});

describe("crear y editar", () => {
  it("valida antes de mandar: sin nombre ni precio no llama a la API", async () => {
    signIn("owner");
    await renderWith(<ProductFormScreen />);
    await fireEvent.press(screen.getByTestId("product-save"));
    expect(screen.getByText("Escribe el nombre del producto")).toBeTruthy();
    expect(screen.getByText("Escribe el precio de venta")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("crea, muestra la ganancia, baja el catálogo y abre el producto nuevo", async () => {
    signIn("owner");
    await renderWith(<ProductFormScreen />);
    await fireEvent.changeText(screen.getByTestId("product-name"), "Empanada");
    await fireEvent.changeText(screen.getByTestId("product-price"), "8");
    await fireEvent.changeText(screen.getByTestId("product-cost"), "5");
    expect(screen.getByTestId("product-margin")).toHaveTextContent(/Ganas Bs\s?3,00 por unidad \(38%\)/);
    await fireEvent.changeText(screen.getByTestId("product-stock"), "20");
    await waitFor(() => expect(screen.getByText("Comida")).toBeTruthy());
    await fireEvent.press(screen.getByText("Comida"));
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/productos/[id]", params: { id: "p-new", creado: "1" } }));
    expect(calls[0]).toMatchObject({ path: "/products", method: "POST", body: { name: "Empanada", price: "8", cost_price: "5", stock: 20, category_id: "c1", category: "Comida" } });
    expect(syncNow).toHaveBeenCalled();
  });

  it("llega con el código escaneado en Productos ya escrito", async () => {
    signIn("owner");
    await renderWith(<ProductFormScreen initialCode=" 7751234000123 " />);
    expect(screen.getByTestId("product-code").props.value).toBe("7751234000123");
  });

  it("un SKU repetido (409) se marca en su campo", async () => {
    signIn("owner");
    failNext = { status: 409, message: "El SKU ya existe" };
    await renderWith(<ProductFormScreen product={product} />);
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(screen.getByText("Ese SKU ya lo tiene otro producto.")).toBeTruthy());
    expect(calls[0]).toMatchObject({ path: "/products/p1", method: "PATCH" });
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it("solo ofrece los descuentos que la tienda permite", async () => {
    signIn("owner");
    storeSettings = { allow_percentage_discount: false, max_percentage_discount: "0", allow_manual_discount: true, max_manual_discount_amount: "5" };
    await renderWith(<ProductFormScreen />);
    await waitFor(() => expect(screen.queryByTestId("product-discount-percentage")).toBeNull());
    expect(screen.getByTestId("product-discount-fixed")).toBeTruthy();
  });

  it("si la tienda no tiene descuentos lo explica en vez de ofrecerlos", async () => {
    signIn("owner");
    storeSettings = { allow_percentage_discount: false, max_percentage_discount: "0", allow_manual_discount: false, max_manual_discount_amount: "0" };
    await renderWith(<ProductFormScreen />);
    await waitFor(() => expect(screen.getByTestId("product-discount-off")).toBeTruthy());
    expect(screen.queryByTestId("product-discount-none")).toBeNull();
  });

  it("sin conexión no deja guardar", async () => {
    signIn("owner");
    useIsOnline.mockReturnValue(false);
    await renderWith(<ProductFormScreen />);
    expect(screen.getByText(/necesitas internet/)).toBeTruthy();
    expect(screen.getByTestId("product-save")).toBeDisabled();
  });
});

describe("SKU automático, categoría nueva y dónde está (como la web)", () => {
  const location = (id: string, label: string) => ({ id, zone: label, shelf: null, level: null, label, product_count: 0 });

  async function fillBasics() {
    await fireEvent.changeText(screen.getByTestId("product-name"), "Leche");
    await fireEvent.changeText(screen.getByTestId("product-price"), "7");
  }

  it("con una categoría muestra el SKU que va a generar la API y lo manda vacío", async () => {
    signIn("owner");
    categories = [{ id: "c2", name: "Bebidas", sku_prefix: "BEB", next_sku_number: 3, is_active: true }];
    await renderWith(<ProductFormScreen />);
    await fillBasics();
    expect(screen.getByTestId("product-sku")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Bebidas")).toBeTruthy());
    await fireEvent.press(screen.getByText("Bebidas"));
    expect(screen.getByTestId("product-sku-auto")).toHaveTextContent(/BEB000003/);
    expect(screen.queryByTestId("product-sku")).toBeNull();
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(calls[0]).toMatchObject({ path: "/products", body: { category_id: "c2", sku: null } });
  });

  it("'Escribir otro' deja poner el SKU a mano", async () => {
    signIn("owner");
    categories = [{ id: "c2", name: "Bebidas", sku_prefix: "BEB", next_sku_number: 3, is_active: true }];
    await renderWith(<ProductFormScreen />);
    await fillBasics();
    await waitFor(() => expect(screen.getByText("Bebidas")).toBeTruthy());
    await fireEvent.press(screen.getByText("Bebidas"));
    await fireEvent.press(screen.getByTestId("product-sku-manual"));
    await fireEvent.changeText(screen.getByTestId("product-sku"), "leche-1");
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(calls[0]).toMatchObject({ body: { sku: "LECHE-1" } });
  });

  it("un SKU escrito antes de elegir categoría no se pisa", async () => {
    signIn("owner");
    categories = [{ id: "c2", name: "Bebidas", sku_prefix: "BEB", next_sku_number: 3, is_active: true }];
    await renderWith(<ProductFormScreen />);
    await fireEvent.changeText(screen.getByTestId("product-sku"), "MIO");
    await waitFor(() => expect(screen.getByText("Bebidas")).toBeTruthy());
    await fireEvent.press(screen.getByText("Bebidas"));
    expect(screen.queryByTestId("product-sku-auto")).toBeNull();
    expect(screen.getByTestId("product-sku").props.value).toBe("MIO");
  });

  it("'+ Nueva' crea la categoría sin salir, la deja elegida y no borra lo escrito", async () => {
    signIn("owner");
    categories = [];
    await renderWith(<ProductFormScreen />);
    await fillBasics();
    await waitFor(() => expect(screen.getByText(/Crea la primera con/)).toBeTruthy());
    await fireEvent.press(screen.getByTestId("product-category-new"));
    await fireEvent.changeText(screen.getByTestId("category-name"), "Lácteos");
    expect(screen.getByTestId("category-prefix").props.value).toBe("LAC");
    await fireEvent.press(screen.getByText("Crear y usar"));
    await waitFor(() => expect(screen.getByTestId("product-sku-auto")).toHaveTextContent(/LAC000001/));
    expect(calls[0]).toMatchObject({ path: "/product-categories", method: "POST", body: { name: "Lácteos", sku_prefix: "LAC" } });
    expect(screen.getByTestId("product-name").props.value).toBe("Leche");
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(calls[1]).toMatchObject({ path: "/products", body: { category_id: "c-new", category: "Lácteos", sku: null } });
  });

  it("dónde está: el primero va como Exhibición, los demás Depósito, y se guarda después de crear", async () => {
    signIn("owner");
    storeLocations = [location("l1", "Pasillo 1"), location("l2", "Depósito A")];
    await renderWith(<ProductFormScreen />);
    await fillBasics();
    await waitFor(() => expect(screen.getByTestId("product-location-l1")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("product-location-l1"));
    await fireEvent.press(screen.getByTestId("product-location-l2"));
    expect(screen.getByText("Pasillo 1 · Exhibición")).toBeTruthy();
    expect(screen.getByText("Depósito A · Depósito")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("product-location-picked-l2"));
    expect(screen.getByText("Depósito A · Exhibición")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/productos/[id]", params: { id: "p-new", creado: "1" } }));
    expect(calls[1]).toMatchObject({
      path: "/products/p-new/locations",
      method: "PUT",
      body: { items: [{ location_id: "l1", kind: "display" }, { location_id: "l2", kind: "display" }] },
    });
  });

  it("'+ Nuevo lugar' lo crea y lo deja marcado", async () => {
    signIn("owner");
    await renderWith(<ProductFormScreen />);
    await waitFor(() => expect(screen.getByText(/Todavía no hay lugares/)).toBeTruthy());
    await fireEvent.press(screen.getByTestId("product-location-new"));
    await fireEvent.changeText(screen.getByTestId("location-zone"), "Heladera");
    await fireEvent.press(screen.getByText("Crear y marcar"));
    await waitFor(() => expect(screen.getByText("Heladera · Exhibición")).toBeTruthy());
    expect(calls[0]).toMatchObject({ path: "/store-locations", method: "POST", body: { zone: "Heladera" } });
  });

  it("sin lugares elegidos no hace el pedido extra", async () => {
    signIn("owner");
    await renderWith(<ProductFormScreen />);
    await fillBasics();
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(calls.map((call) => call.path)).toEqual(["/products"]);
  });

  it("si los lugares fallan, el producto igual queda y el detalle lo avisa", async () => {
    signIn("owner");
    failLocations = true;
    storeLocations = [location("l1", "Pasillo 1")];
    await renderWith(<ProductFormScreen />);
    await fillBasics();
    await waitFor(() => expect(screen.getByTestId("product-location-l1")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("product-location-l1"));
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/productos/[id]", params: { id: "p-new", creado: "1", lugares: "error" } }),
    );
  });

  it("al editar trae los lugares del producto y solo los guarda si cambian", async () => {
    signIn("owner");
    storeLocations = [location("l1", "Pasillo 1"), location("l2", "Depósito A")];
    const placed = { ...product, locations: [{ ...location("l1", "Pasillo 1"), kind: "display" as const }] };
    await renderWith(<ProductFormScreen product={placed} />);
    await waitFor(() => expect(screen.getByText("Pasillo 1 · Exhibición")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(calls.map((call) => call.path)).toEqual(["/products/p1"]);

    calls.length = 0;
    mockRouter.back.mockClear();
    await fireEvent.press(screen.getByTestId("product-location-l2"));
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(calls[1]).toMatchObject({
      path: "/products/p1/locations",
      body: { items: [{ location_id: "l1", kind: "display" }, { location_id: "l2", kind: "storage" }] },
    });
  });

  it("al editar, el SKU se escribe a mano (no se regenera)", async () => {
    signIn("owner");
    categories = [{ id: "c2", name: "Bebidas", sku_prefix: "BEB", next_sku_number: 3, is_active: true }];
    await renderWith(<ProductFormScreen product={{ ...product, category_id: "c2", category: "Bebidas" }} />);
    await waitFor(() => expect(screen.getByText("Bebidas")).toBeTruthy());
    expect(screen.queryByTestId("product-sku-auto")).toBeNull();
    expect(screen.getByTestId("product-sku").props.value).toBe("SAL");
  });

  it("reglas de los lugares", () => {
    let value = addLocation([], "a");
    value = addLocation(value, "b");
    expect(value).toEqual([{ location_id: "a", kind: "display" }, { location_id: "b", kind: "storage" }]);
    expect(addLocation(value, "a")).toBe(value);
    const full = ["1", "2", "3", "4", "5", "6"].reduce((acc, id) => addLocation(acc, id), [] as ReturnType<typeof addLocation>);
    expect(addLocation(full, "7")).toHaveLength(6);
    expect(toggleLocationKind(value, "a")[0].kind).toBe("storage");
    expect(removeLocation(value, "a")).toEqual([{ location_id: "b", kind: "storage" }]);
    expect(sameLocations(value, [...value])).toBe(true);
    expect(sameLocations(value, toggleLocationKind(value, "b"))).toBe(false);
    expect(pickedFromProduct(undefined)).toEqual([]);
  });
});

describe("ajustar stock", () => {
  it("descontar pide la razón, avisa lo que queda y manda el lote elegido", async () => {
    signIn("manager");
    mockParams = { id: "p1", modo: "descontar" };
    await renderWith(<StockAdjustScreen />);
    await waitFor(() => expect(screen.getByTestId("stock-quantity")).toBeTruthy());
    await fireEvent.changeText(screen.getByTestId("stock-quantity"), "2");
    expect(screen.getByTestId("stock-after")).toHaveTextContent(/Quedarán 6 unidades/);
    await fireEvent.press(screen.getByTestId("stock-save"));
    expect(screen.getByText(/Escribe la razón/)).toBeTruthy();
    expect(calls).toHaveLength(0);
    await fireEvent.press(screen.getByText("Vencido"));
    await waitFor(() => expect(screen.getByText(/quedan 5/)).toBeTruthy());
    await fireEvent.press(screen.getByText(/quedan 5/));
    await fireEvent.press(screen.getByTestId("stock-save"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(calls).toEqual([{ path: "/products/p1/stock", method: "PATCH", body: { quantity: -2, reason: "Vencido", batch_id: "b1" } }]);
  });

  it("no deja descontar más de lo que hay", async () => {
    signIn("owner");
    mockParams = { id: "p1", modo: "descontar" };
    await renderWith(<StockAdjustScreen />);
    await waitFor(() => expect(screen.getByTestId("stock-quantity")).toBeTruthy());
    await fireEvent.changeText(screen.getByTestId("stock-quantity"), "9");
    expect(screen.getByTestId("stock-after")).toHaveTextContent(/No alcanza: hay 8 unidades/);
    await fireEvent.press(screen.getByText("Conteo físico"));
    await fireEvent.press(screen.getByTestId("stock-save"));
    expect(screen.getByText("Stock insuficiente: hay 8")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

describe("detalle (como la web: foto chica, cuatro tarjetas, Ajustar stock y Editar)", () => {
  it("el dueño ve precio, stock, costo y margen, vencimiento, lotes, movimientos y dónde está", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByText("Costo y margen")).toBeTruthy());
    expect(screen.getByTestId("product-thumb-initials")).toBeTruthy();
    expect(screen.getByText("SAL")).toBeTruthy();
    expect(screen.getByText("8 u.")).toBeTruthy();
    expect(screen.getByText("Disponible")).toBeTruthy();
    expect(screen.getByText("Avisa si baja de 2")).toBeTruthy();
    expect(screen.getByText(/Ganas/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText("10/01")).toBeTruthy());
    expect(screen.getByText("Vence 10/01 · quedan 5")).toBeTruthy();
    expect(screen.getByText(/sin fecha: 3 u\./)).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Ajuste: Roto o dañado")).toBeTruthy());
    expect(screen.getByText("Sin lugar asignado. Márcalo para que los cajeros lo encuentren al vender.")).toBeTruthy();
    expect(screen.getByTestId("product-stock-adjust")).toBeTruthy();
    expect(screen.getByTestId("product-edit")).toBeTruthy();
    // La foto ya no ocupa la pantalla: se cambia en Editar.
    expect(screen.queryByTestId("product-photo")).toBeNull();
    // Pocos movimientos: no hace falta "Ver todos".
    expect(screen.queryByTestId("product-movements-all")).toBeNull();
  });

  it("Ajustar stock abre la pantalla de stock y Editar el formulario", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByTestId("product-stock-adjust")).toBeEnabled());
    await fireEvent.press(screen.getByTestId("product-stock-adjust"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/productos/stock/[id]", params: { id: "p1" } });
    await fireEvent.press(screen.getByTestId("product-edit"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/productos/editar/[id]", params: { id: "p1" } });
  });

  it("sin costo ofrece agregarlo; con descuento muestra el precio rebajado y el original tachado", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    api.request.mockImplementation((path: string, options?: { method?: string }) =>
      path === "/products/p1" && !options?.method
        ? Promise.resolve({ ...product, cost_price: null, discount_type: "percentage", discount_value: "10", effective_price: "13.05" })
        : fakeApi(path, options),
    );
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByTestId("product-add-cost")).toBeTruthy());
    expect(screen.getByText(/−10%/)).toBeTruthy();
    expect(screen.getByText(/13,05/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("product-add-cost"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/productos/editar/[id]", params: { id: "p1" } });
  });

  it("con más de 5 movimientos muestra 5 y 'Ver todos' trae el resto", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    const many = Array.from({ length: 8 }, (_, n) => ({
      id: `m${n}`,
      product_id: "p1",
      sale_id: null,
      movement_type: "manual_adjustment",
      quantity_delta: -1,
      stock_after: 8 - n,
      reason: `Razón ${n}`,
      device_id: null,
      created_at: "2026-12-25T15:00:00Z",
    }));
    const limits: unknown[] = [];
    api.request.mockImplementation((path: string, options?: { method?: string; query?: { limit?: number } }) => {
      if (path === "/products/p1/stock-movements") {
        limits.push(options?.query?.limit);
        return Promise.resolve({ items: many, total: 8, limit: 10, offset: 0 });
      }
      return fakeApi(path, options);
    });
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByText("Ajuste: Razón 4")).toBeTruthy());
    expect(screen.queryByText("Ajuste: Razón 5")).toBeNull();
    await fireEvent.press(screen.getByTestId("product-movements-all"));
    await waitFor(() => expect(screen.getByText("Ajuste: Razón 7")).toBeTruthy());
    expect(limits).toContain(50);
    expect(screen.queryByTestId("product-movements-all")).toBeNull();
  });

  it("'Elegir lugares' guarda dónde está sin salir del detalle", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    storeLocations = [{ id: "l1", zone: "Pasillo 1", shelf: null, level: null, label: "Pasillo 1", product_count: 0 }];
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByTestId("product-places-edit")).toBeEnabled());
    await fireEvent.press(screen.getByTestId("product-places-edit"));
    await waitFor(() => expect(screen.getByText("Pasillo 1")).toBeTruthy());
    await fireEvent.press(screen.getByText("Pasillo 1"));
    await fireEvent.press(screen.getByTestId("product-places-save"));
    await waitFor(() => expect(screen.getByText("Lugares guardados.")).toBeTruthy());
    const put = calls.find((call) => call.path === "/products/p1/locations");
    expect(put?.method).toBe("PUT");
    expect(put?.body).toEqual({ items: [{ location_id: "l1", kind: "display" }] });
  });

  it("el ⋯ del dueño tiene Imprimir etiqueta", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByText("Costo y margen")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("product-more"));
    await fireEvent.press(screen.getByTestId("product-more-label"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/ajustes/etiquetas", params: { producto: "p1" } });
  });

  it("el cajero no ve acciones, costo ni para cambiar lugares", async () => {
    signIn("cashier");
    mockParams = { id: "p1" };
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByText("Salteña")).toBeTruthy());
    expect(screen.queryByTestId("product-edit")).toBeNull();
    expect(screen.queryByTestId("product-stock-adjust")).toBeNull();
    expect(screen.queryByText("Costo y margen")).toBeNull();
    expect(screen.queryByTestId("product-places-edit")).toBeNull();
  });

  it("sin conexión muestra lo del teléfono y apaga los cambios", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    useIsOnline.mockReturnValue(false);
    useCatalogProduct.mockReturnValue({ data: fromApiProduct(product), isPending: false });
    await renderWith(<ProductDetailScreen />);
    expect(screen.getByText(/Ves lo guardado en el teléfono/)).toBeTruthy();
    expect(screen.getByTestId("product-edit")).toBeDisabled();
    expect(screen.getByTestId("product-stock-adjust")).toBeDisabled();
    expect(screen.getByTestId("product-places-edit")).toBeDisabled();
    expect(api.request).not.toHaveBeenCalled();
  });
});

describe("foto en el formulario (Reemplazar foto / Quitar foto, como la web)", () => {
  const picked = { uri: "file:///x.jpg", mimeType: "image/jpeg", name: "producto.jpg" };
  // El menú de la foto (y el "¿Quitar la foto?") se responde tocando el botón con ese texto.
  function answer(...texts: string[]) {
    jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => texts.includes(button.text ?? ""))?.onPress?.();
    });
  }

  it("al editar, Reemplazar foto la sube enseguida con la versión del producto", async () => {
    signIn("owner");
    pickProductPhoto.mockResolvedValue({ status: "ok", photo: picked });
    answer("Elegir de la galería");
    api.request.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path === "/products/p1/photo") {
        calls.push({ path, method: options?.method, body: options?.body });
        return Promise.resolve({ ...product, photo_url: "https://img/x.jpg", version: 4 });
      }
      return fakeApi(path, options);
    });
    await renderWith(<ProductFormScreen product={{ ...product, photo_url: "https://img/old.jpg" }} />);
    expect(screen.getByTestId("product-photo-image")).toBeTruthy();
    expect(screen.getByText("Reemplazar foto")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("product-photo-pick"));
    await waitFor(() => expect(calls.some((call) => call.path === "/products/p1/photo")).toBe(true));
    const upload = calls.find((call) => call.path === "/products/p1/photo");
    expect(upload?.method).toBe("POST");
    expect((upload?.body as FormData).get("version")).toBe("3");
  });

  it("Quitar foto pregunta y la borra", async () => {
    signIn("owner");
    answer("Quitar");
    await renderWith(<ProductFormScreen product={{ ...product, photo_url: "https://img/old.jpg" }} />);
    await fireEvent.press(screen.getByTestId("product-photo-remove"));
    await waitFor(() => expect(screen.getByTestId("product-photo-empty")).toBeTruthy());
    expect(calls[0]).toMatchObject({ path: "/products/p1/photo", method: "DELETE" });
    expect(screen.getByText("Agregar foto")).toBeTruthy();
  });

  it("al crear, la foto elegida se sube después de crear el producto", async () => {
    signIn("owner");
    pickProductPhoto.mockResolvedValue({ status: "ok", photo: picked });
    answer("Sacar foto");
    await renderWith(<ProductFormScreen />);
    await fireEvent.press(screen.getByTestId("product-photo-pick"));
    await waitFor(() => expect(screen.getByTestId("product-photo-image")).toBeTruthy());
    expect(calls).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId("product-name"), "Empanada");
    await fireEvent.changeText(screen.getByTestId("product-price"), "5");
    await fireEvent.changeText(screen.getByTestId("product-stock"), "3");
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(calls.map((call) => call.path)).toEqual(["/products", "/products/p-new/photo"]);
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/productos/[id]", params: { id: "p-new", creado: "1" } });
  });

  it("si la foto falla al crear, el producto queda y el detalle lo avisa", async () => {
    signIn("owner");
    pickProductPhoto.mockResolvedValue({ status: "ok", photo: picked });
    answer("Sacar foto");
    api.request.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.endsWith("/photo")) {
        const { ApiError } = jest.requireActual("@/data/api/errors");
        return Promise.reject(new ApiError("Muy grande", 413, "http"));
      }
      return fakeApi(path, options);
    });
    await renderWith(<ProductFormScreen />);
    await fireEvent.press(screen.getByTestId("product-photo-pick"));
    await fireEvent.changeText(screen.getByTestId("product-name"), "Empanada");
    await fireEvent.changeText(screen.getByTestId("product-price"), "5");
    await fireEvent.changeText(screen.getByTestId("product-stock"), "3");
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/productos/[id]", params: { id: "p-new", creado: "1", foto: "error" } }),
    );
  });

  it("las secciones van en el orden de la web: Foto, Datos, Precio, Stock, Descuento", async () => {
    signIn("owner");
    await renderWith(<ProductFormScreen />);
    const titles = ["Foto", "Datos", "Precio", "Stock", "Descuento"];
    titles.forEach((title) => expect(screen.getByText(title)).toBeTruthy());
    const json = JSON.stringify(screen.toJSON());
    const positions = titles.map((title) => json.indexOf(`"${title}"`));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});

describe("SKU sin categoría (PRD000001…)", () => {
  async function fillBasics() {
    await fireEvent.changeText(screen.getByTestId("product-name"), "Vela");
    await fireEvent.changeText(screen.getByTestId("product-price"), "1");
  }

  it("sin categoría muestra el SKU de la tienda y lo manda vacío para que lo arme la API", async () => {
    signIn("owner");
    genericSku = "PRD000004";
    await renderWith(<ProductFormScreen />);
    await fillBasics();
    await waitFor(() => expect(screen.getByTestId("product-sku-auto")).toHaveTextContent(/PRD000004/));
    expect(screen.queryByTestId("product-sku")).toBeNull();
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(calls[0]).toMatchObject({ path: "/products", body: { category_id: null, sku: null } });
  });

  it("al elegir una categoría pasa a su prefijo y al quitarla vuelve al de la tienda", async () => {
    signIn("owner");
    genericSku = "PRD000004";
    categories = [{ id: "c2", name: "Bebidas", sku_prefix: "BEB", next_sku_number: 3, is_active: true }];
    await renderWith(<ProductFormScreen />);
    await waitFor(() => expect(screen.getByTestId("product-sku-auto")).toHaveTextContent(/PRD000004/));
    await fireEvent.press(screen.getByText("Bebidas"));
    expect(screen.getByTestId("product-sku-auto")).toHaveTextContent(/BEB000003/);
    await fireEvent.press(screen.getByText("Sin categoría"));
    expect(screen.getByTestId("product-sku-auto")).toHaveTextContent(/PRD000004/);
  });

  it("'Escribir otro' también sirve sin categoría", async () => {
    signIn("owner");
    genericSku = "PRD000004";
    await renderWith(<ProductFormScreen />);
    await fillBasics();
    await waitFor(() => expect(screen.getByTestId("product-sku-manual")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("product-sku-manual"));
    await fireEvent.changeText(screen.getByTestId("product-sku"), "vela-1");
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(calls[0]).toMatchObject({ body: { sku: "VELA-1" } });
  });

  it("si no se pudo leer el número, queda el campo para escribirlo (la API igual lo arma)", async () => {
    signIn("owner");
    await renderWith(<ProductFormScreen />);
    await waitFor(() => expect(getPaths).toContain("/products/next-sku"));
    expect(screen.getByTestId("product-sku")).toBeTruthy();
    expect(screen.queryByTestId("product-sku-auto")).toBeNull();
  });

  it("al editar no lo pide", async () => {
    signIn("owner");
    genericSku = "PRD000004";
    await renderWith(<ProductFormScreen product={product as never} />);
    await waitFor(() => expect(screen.getByTestId("product-sku")).toBeTruthy());
    expect(getPaths).not.toContain("/products/next-sku");
  });
});

describe("detalle: ⋯ Ver QR, Duplicar y Eliminar (como la web)", () => {
  async function openMore() {
    await waitFor(() => expect(screen.getByTestId("product-more")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("product-more"));
  }

  it("el dueño ve las tres; el QR se arma en el teléfono y lleva a imprimir la etiqueta", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    await renderWith(<ProductDetailScreen />);
    await openMore();
    expect(screen.getByTestId("product-more-qr")).toBeTruthy();
    expect(screen.getByTestId("product-more-duplicate")).toBeTruthy();
    expect(screen.getByTestId("product-more-delete")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("product-more-qr"));
    await waitFor(() => expect(screen.getByTestId("product-qr-image")).toBeTruthy());
    expect(screen.getByLabelText("QR para QR-SAL")).toBeTruthy();
    expect(screen.getByText("QR-SAL · Salteña")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("product-qr-print"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/ajustes/etiquetas", params: { producto: "p1" } });
  });

  it("Duplicar abre Nuevo producto con ?duplicar=", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    await renderWith(<ProductDetailScreen />);
    await openMore();
    await fireEvent.press(screen.getByTestId("product-more-duplicate"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/productos/nuevo", params: { duplicar: "p1" } });
  });

  it("Eliminar pide escribir ELIMINAR, borra y vuelve a la lista con el aviso", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    await renderWith(<ProductDetailScreen />);
    await openMore();
    await fireEvent.press(screen.getByTestId("product-more-delete"));
    expect(screen.getByText("¿Eliminar Salteña?")).toBeTruthy();
    expect(screen.getByText(/Las ventas pasadas y su historial se conservan/)).toBeTruthy();
    expect(screen.getByTestId("product-delete-submit")).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId("product-delete-confirm"), "eliminar");
    expect(screen.getByTestId("product-delete-submit")).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId("product-delete-confirm"), "ELIMINAR");
    await fireEvent.press(screen.getByTestId("product-delete-submit"));
    await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: "/productos", params: { eliminado: "Salteña" } }));
    expect(calls).toEqual([{ path: "/products/p1", method: "DELETE", body: undefined }]);
    // El catálogo del teléfono se pone al día antes de volver, para que ya no aparezca.
    expect(syncNow).toHaveBeenCalled();
  });

  it("si la API no deja borrar, lo dice y no sale del detalle", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    failNext = { status: 404, message: "Producto no encontrado" };
    await renderWith(<ProductDetailScreen />);
    await openMore();
    await fireEvent.press(screen.getByTestId("product-more-delete"));
    await fireEvent.changeText(screen.getByTestId("product-delete-confirm"), "ELIMINAR");
    await fireEvent.press(screen.getByTestId("product-delete-submit"));
    await waitFor(() => expect(screen.getByText("Producto no encontrado")).toBeTruthy());
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  it("el cajero solo ve Ver QR", async () => {
    signIn("cashier");
    mockParams = { id: "p1" };
    await renderWith(<ProductDetailScreen />);
    await openMore();
    expect(screen.getByTestId("product-more-qr")).toBeTruthy();
    expect(screen.queryByTestId("product-more-duplicate")).toBeNull();
    expect(screen.queryByTestId("product-more-delete")).toBeNull();
    await fireEvent.press(screen.getByTestId("product-more-qr"));
    await waitFor(() => expect(screen.getByTestId("product-qr-image")).toBeTruthy());
    expect(screen.queryByTestId("product-qr-print")).toBeNull();
  });

  it("el cajero sin código de barras no tiene ⋯", async () => {
    signIn("cashier");
    mockParams = { id: "p1" };
    api.request.mockImplementation((path: string, options?: { method?: string }) =>
      path === "/products/p1" && !options?.method ? Promise.resolve({ ...product, qr_code: null }) : fakeApi(path, options),
    );
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByText("Salteña")).toBeTruthy());
    expect(screen.queryByTestId("product-more")).toBeNull();
  });

  it("sin conexión el QR sigue andando; duplicar y eliminar se apagan", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    useIsOnline.mockReturnValue(false);
    useCatalogProduct.mockReturnValue({ data: fromApiProduct(product), isPending: false });
    await renderWith(<ProductDetailScreen />);
    await openMore();
    expect(screen.getByTestId("product-more-duplicate")).toBeDisabled();
    expect(screen.getByTestId("product-more-delete")).toBeDisabled();
    await fireEvent.press(screen.getByTestId("product-more-qr"));
    await waitFor(() => expect(screen.getByTestId("product-qr-image")).toBeTruthy());
  });
});

describe("Duplicar: Nuevo producto con los datos de otro", () => {
  const location = (id: string, label: string) => ({ id, zone: label, shelf: null, level: null, label, product_count: 0 });

  it("copia los datos y los lugares; SKU, código y stock empiezan vacíos", async () => {
    signIn("owner");
    storeLocations = [location("l1", "Pasillo 1")];
    const source = { ...product, locations: [{ ...location("l1", "Pasillo 1"), kind: "display" as const }] };
    await renderWith(<ProductFormScreen duplicateOf={source} />);
    expect(screen.getByText("Copiado de Salteña")).toBeTruthy();
    expect(screen.getByTestId("product-name").props.value).toBe("Salteña (copia)");
    expect(screen.getByTestId("product-price").props.value).toBe("14,50");
    expect(screen.getByTestId("product-cost").props.value).toBe("9");
    await waitFor(() => expect(screen.getByText("Pasillo 1 · Exhibición")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("product-save"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/productos/[id]", params: { id: "p-new", creado: "1" } }));
    expect(calls[0]).toMatchObject({ path: "/products", method: "POST", body: { name: "Salteña (copia)", price: "14.50", cost_price: "9", sku: null, qr_code: null, stock: 0, photo_url: null } });
    // Los lugares copiados se guardan aunque no se hayan tocado.
    expect(calls[1]).toMatchObject({ path: "/products/p-new/locations", method: "PUT", body: { items: [{ location_id: "l1", kind: "display" }] } });
  });

  it("?duplicar= trae el producto del servidor y arma el formulario", async () => {
    signIn("owner");
    await renderWith(<ProductFormGate duplicateId="p1" />);
    await waitFor(() => expect(screen.getByTestId("product-name").props.value).toBe("Salteña (copia)"));
    expect(getPaths).toContain("/products/p1");
  });

  it("si el producto a duplicar ya no existe, el formulario queda vacío (como la web)", async () => {
    signIn("owner");
    await renderWith(<ProductFormGate duplicateId="p-borrado" />);
    await waitFor(() => expect(screen.getByTestId("product-name")).toBeTruthy());
    expect(screen.getByTestId("product-name").props.value).toBe("");
    expect(screen.queryByText(/Copiado de/)).toBeNull();
  });
});
