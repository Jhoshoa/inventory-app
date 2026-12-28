import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Alert } from "react-native";
import { photoFormData, saveProductRequest } from "@/data/queries/products";
import { useSession } from "@/session/sessionStore";
import { photoTargetSize } from "./photo";
import { ProductDetailScreen } from "./ProductDetailScreen";
import { ProductFormScreen } from "./ProductFormScreen";
import { fromApiProduct } from "./productView";
import { StockAdjustScreen, stockAfter } from "./StockAdjustScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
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
    return Promise.resolve(product);
  }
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
  if (path === "/product-categories") return Promise.resolve({ items: [{ id: "c1", name: "Comida", sku_prefix: null, next_sku_number: 1, is_active: true }] });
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

describe("detalle", () => {
  it("el dueño ve costo, lotes, historial y las acciones; la foto se sube con la versión", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    pickProductPhoto.mockResolvedValue({ status: "ok", photo: { uri: "file:///x.jpg", mimeType: "image/jpeg", name: "producto.jpg" } });
    jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.text === "Elegir de la galería")?.onPress?.();
    });
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByText("Costo")).toBeTruthy());
    expect(screen.getByText(/Ganas/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Vence 10/01")).toBeTruthy());
    expect(screen.getByText("Además 3 unidades sin vencimiento.")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Ajuste: Roto o dañado")).toBeTruthy());
    expect(screen.getByTestId("product-edit")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("product-photo"));
    await waitFor(() => expect(screen.getByText("Foto guardada.")).toBeTruthy());
    expect(calls[0].path).toBe("/products/p1/photo");
    expect(calls[0].method).toBe("POST");
  });

  it("el cajero no ve acciones ni costo", async () => {
    signIn("cashier");
    mockParams = { id: "p1" };
    await renderWith(<ProductDetailScreen />);
    await waitFor(() => expect(screen.getByText("Salteña")).toBeTruthy());
    expect(screen.queryByTestId("product-edit")).toBeNull();
    expect(screen.queryByTestId("product-stock-add")).toBeNull();
    expect(screen.queryByText("Costo")).toBeNull();
  });

  it("sin conexión muestra lo del teléfono y apaga los cambios", async () => {
    signIn("owner");
    mockParams = { id: "p1" };
    useIsOnline.mockReturnValue(false);
    useCatalogProduct.mockReturnValue({ data: fromApiProduct(product), isPending: false });
    await renderWith(<ProductDetailScreen />);
    expect(screen.getByText(/Ves lo guardado en el teléfono/)).toBeTruthy();
    expect(screen.getByTestId("product-edit")).toBeDisabled();
    expect(screen.getByTestId("product-stock-add")).toBeDisabled();
    expect(api.request).not.toHaveBeenCalled();
  });
});
