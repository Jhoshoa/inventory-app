import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { useSession } from "@/session/sessionStore";
import { ProductsScreen } from "./ProductsScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({}) }));
jest.mock("@shopify/flash-list", () => {
  const { View } = jest.requireActual("react-native");
  return {
    FlashList: ({ data, renderItem, ListEmptyComponent }: { data: unknown[]; renderItem: (info: { item: unknown }) => unknown; ListEmptyComponent: unknown }) => (
      <View>{data.length ? data.map((item, index) => <View key={index}>{renderItem({ item }) as never}</View>) : (ListEmptyComponent as never)}</View>
    ),
  };
});
jest.mock("@/data/sync/syncEngine", () => ({ syncNow: jest.fn(), useSyncStatus: () => ({ status: "idle", lastSyncedAt: "2026-12-28T10:00:00Z", pending: 0, conflicts: 0 }) }));
let mockOnline = true;
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => mockOnline }));
jest.mock("@/features/sync/SessionBanners", () => ({ SessionBanners: () => null }));
let mockProducts: Record<string, unknown>[] = [];
const mockSearch = jest.fn();
jest.mock("./useCatalog", () => ({
  useCatalogCounts: () => ({ data: { total: 4, low: 2, out: 1 } }),
  useCatalogCategories: () => ({ data: ["Lácteos", "Panadería"] }),
  useCatalogSearch: (filters: unknown) => {
    mockSearch(filters);
    return { data: { pages: [mockProducts] }, isPending: false, hasNextPage: false };
  },
}));
let mockExpiring: { data?: { ids: string[]; total: number }; isPending: boolean } = { data: { ids: ["p-2"], total: 3 }, isPending: false };
jest.mock("@/data/queries/products", () => ({ useExpiringProducts: () => mockExpiring }));
const mockUpdateStore = jest.fn();
jest.mock("@/data/queries/store", () => ({
  useStore: () => ({ data: { default_alert_days: 5 } }),
  useUpdateStore: () => ({ mutateAsync: mockUpdateStore, isPending: false }),
}));
const mockDownload = jest.fn();
jest.mock("@/features/reports/exportFile", () => ({ downloadExport: (...args: unknown[]) => mockDownload(...args) }));
const mockFindByCode = jest.fn();
jest.mock("@/data/db/database", () => ({ openCatalog: async () => ({ findByCode: mockFindByCode }) }));
let mockScan: ((event: { data: string }) => void) | undefined;
jest.mock("expo-camera", () => ({
  CameraView: ({ onBarcodeScanned }: { onBarcodeScanned: (event: { data: string }) => void }) => {
    mockScan = onBarcodeScanned;
    return null;
  },
  useCameraPermissions: () => [{ granted: true }, jest.fn()],
}));

function renderScreen(role = "owner") {
  useSession.setState({
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "store-a", store_name: "Tienda Ana", currency: "BOB", locale: "es-BO", country: "BO", branch_id: "b1" } as never,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProductsScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockScan = undefined;
  mockOnline = true;
  mockProducts = [];
  mockExpiring = { data: { ids: ["p-2"], total: 3 }, isPending: false };
});

const lastSearch = () => mockSearch.mock.calls[mockSearch.mock.calls.length - 1][0];

function item(id: string, extra: Record<string, unknown> = {}) {
  return { id, name: `Producto ${id}`, price: "10.00", effectivePrice: "10.00", stock: 5, minStock: 1, unit: "unidad", sku: null, category: null, photoUrl: null, locations: [], ...extra };
}

describe("Productos: buscar por código de barras", () => {
  it("si el código es de un producto, abre su detalle", async () => {
    mockFindByCode.mockResolvedValue({ id: "p-7" });
    await renderScreen();
    await fireEvent.press(screen.getByTestId("products-scan"));
    await waitFor(() => expect(mockScan).toBeDefined());
    await mockScan?.({ data: "7751234000123" });
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/productos/[id]", params: { id: "p-7" } }));
    expect(mockFindByCode).toHaveBeenCalledWith("7751234000123");
  });

  it("si no está en el catálogo, el dueño puede crearlo con ese código", async () => {
    mockFindByCode.mockResolvedValue(null);
    await renderScreen();
    await fireEvent.press(screen.getByTestId("products-scan"));
    await waitFor(() => expect(mockScan).toBeDefined());
    await mockScan?.({ data: "999000111" });
    await waitFor(() => expect(screen.getByText("Ese código no está en tu catálogo")).toBeTruthy());
    expect(screen.getByTestId("products-search").props.value).toBe("999000111");
    await fireEvent.press(screen.getByText("Crear con este código"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/productos/nuevo", params: { codigo: "999000111" } });
  });

  it("el cajero ve que no está, sin la opción de crear", async () => {
    mockFindByCode.mockResolvedValue(null);
    await renderScreen("cashier");
    await fireEvent.press(screen.getByTestId("products-scan"));
    await waitFor(() => expect(mockScan).toBeDefined());
    await mockScan?.({ data: "123" });
    await waitFor(() => expect(screen.getByText("Ningún producto tiene el código 123.")).toBeTruthy());
    expect(screen.queryByText("Crear con este código")).toBeNull();
  });
});

describe("Productos: lista como la web en el celular", () => {
  it("cada fila lleva la foto o las iniciales", async () => {
    mockProducts = [item("p-1", { name: "Leche Pil", photoUrl: "https://res.cloudinary.com/demo/leche.png" }), item("p-2", { name: "Pan blanco" })];
    await renderScreen();
    expect(within(screen.getByTestId("product-p-1")).getByTestId("product-thumb-photo")).toBeTruthy();
    expect(within(screen.getByTestId("product-p-2")).getByText("PB")).toBeTruthy();
  });

  it("los cinco chips de stock, con los conteos (Por vencer viene de la API)", async () => {
    await renderScreen();
    expect(screen.getByText("Todos")).toBeTruthy();
    expect(screen.getByText("Disponible")).toBeTruthy();
    expect(screen.getByText("Stock bajo · 2")).toBeTruthy();
    expect(screen.getByText("Sin stock · 1")).toBeTruthy();
    expect(screen.getByText("Por vencer · 3")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("products-chip-available"));
    expect(lastSearch()).toMatchObject({ stock: "available" });
    await fireEvent.press(screen.getByTestId("products-chip-expiring"));
    expect(lastSearch()).toMatchObject({ stock: "expiring", ids: ["p-2"] });
  });

  it("Por vencer sin internet lo explica en vez de mostrar una lista vacía", async () => {
    mockOnline = false;
    mockExpiring = { data: undefined, isPending: false };
    await renderScreen();
    await fireEvent.press(screen.getByTestId("products-chip-expiring"));
    expect(screen.getByText("Necesitas internet para ver los por vencer")).toBeTruthy();
    await fireEvent.press(screen.getByText("Ver todos"));
    expect(lastSearch()).toMatchObject({ stock: "all" });
  });

  it("Filtros: categoría y orden, el número en el botón y Limpiar", async () => {
    await renderScreen();
    expect(screen.queryByTestId("products-filters-count")).toBeNull();
    await fireEvent.press(screen.getByTestId("products-filters"));
    await fireEvent.press(screen.getByTestId("products-filter-category-Lácteos"));
    await fireEvent.press(screen.getByTestId("products-filter-sort-price"));
    expect(lastSearch()).toMatchObject({ category: "Lácteos", sort: "price", direction: "asc" });
    await fireEvent.press(screen.getByTestId("products-filter-direction-desc"));
    expect(lastSearch()).toMatchObject({ sort: "price", direction: "desc" });
    // "Actualizado" empieza por lo más nuevo, como en la web.
    await fireEvent.press(screen.getByTestId("products-filter-sort-updated_at"));
    expect(lastSearch()).toMatchObject({ sort: "updated_at", direction: "desc" });
    await fireEvent.press(screen.getByTestId("products-filter-done"));
    expect(screen.getByTestId("products-filters-count")).toHaveTextContent("2");
    expect(screen.getByTestId("products-filters-summary")).toHaveTextContent("Lácteos · Actualizado Más recientes");
    await fireEvent.press(screen.getByTestId("products-filters"));
    await fireEvent.press(screen.getByTestId("products-filter-clear"));
    expect(lastSearch()).toMatchObject({ stock: "all", category: null, sort: "name", direction: "asc" });
  });

  it("al escanear un código que no está, se quitan los filtros para buscarlo en todo", async () => {
    mockFindByCode.mockResolvedValue(null);
    await renderScreen();
    await fireEvent.press(screen.getByTestId("products-chip-out"));
    await fireEvent.press(screen.getByTestId("products-scan"));
    await waitFor(() => expect(mockScan).toBeDefined());
    await mockScan?.({ data: "555" });
    await waitFor(() => expect(lastSearch()).toMatchObject({ stock: "all", category: null }));
  });
});

describe("Productos: Más acciones (⋯)", () => {
  it("solo el dueño la ve", async () => {
    await renderScreen("cashier");
    expect(screen.queryByTestId("products-more")).toBeNull();
  });

  it("lleva a importar, etiquetas, categorías y lugares", async () => {
    await renderScreen();
    const open = async () => fireEvent.press(screen.getByTestId("products-more"));
    await open();
    expect(screen.getByText("Muchos productos de una vez")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("products-more-import"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/productos/importar");
    await open();
    await fireEvent.press(screen.getByTestId("products-more-labels"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/ajustes/etiquetas");
    await open();
    await fireEvent.press(screen.getByTestId("products-more-categories"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/ajustes/categorias");
    await open();
    await fireEvent.press(screen.getByTestId("products-more-locations"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/ajustes/lugares");
  });

  it("descarga la lista en CSV", async () => {
    mockDownload.mockResolvedValue("file://productos.csv");
    await renderScreen();
    await fireEvent.press(screen.getByTestId("products-more"));
    await fireEvent.press(screen.getByTestId("products-more-export"));
    await waitFor(() => expect(mockDownload).toHaveBeenCalledWith("products", { from: "", to: "" }));
  });

  it("si la descarga falla, lo dice en la hoja", async () => {
    mockDownload.mockRejectedValue(new Error("Este teléfono no permite compartir archivos."));
    await renderScreen();
    await fireEvent.press(screen.getByTestId("products-more"));
    await fireEvent.press(screen.getByTestId("products-more-export"));
    await waitFor(() => expect(screen.getByText("Este teléfono no permite compartir archivos.")).toBeTruthy());
  });

  it("el aviso de vencimiento se cambia desde aquí (PATCH /store)", async () => {
    mockUpdateStore.mockResolvedValue({ default_alert_days: 7 });
    await renderScreen();
    await fireEvent.press(screen.getByTestId("products-more"));
    expect(screen.getByText("5 días antes")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("products-more-alert"));
    await fireEvent.changeText(screen.getByTestId("products-alert-days"), "400");
    await fireEvent.press(screen.getByTestId("products-alert-save"));
    expect(screen.getByText("Un número entero de 0 a 365")).toBeTruthy();
    expect(mockUpdateStore).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("products-alert-days"), "7");
    await fireEvent.press(screen.getByTestId("products-alert-save"));
    await waitFor(() => expect(mockUpdateStore).toHaveBeenCalledWith({ default_alert_days: 7 }));
    await waitFor(() => expect(screen.getByText("Aviso de vencimiento guardado: 7 días antes.")).toBeTruthy());
  });

  it("sin internet, importar y descargar se apagan y el aviso no aparece", async () => {
    mockOnline = false;
    await renderScreen();
    await fireEvent.press(screen.getByTestId("products-more"));
    expect(screen.getByTestId("products-more-import")).toBeDisabled();
    expect(screen.getByTestId("products-more-export")).toBeDisabled();
    expect(screen.queryByTestId("products-more-alert")).toBeNull();
    // Etiquetas, categorías y lugares abren su pantalla (cada una avisa si necesita red).
    expect(screen.getByTestId("products-more-labels")).not.toBeDisabled();
  });
});
