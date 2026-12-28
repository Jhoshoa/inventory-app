import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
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
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => true }));
jest.mock("@/features/sync/SessionBanners", () => ({ SessionBanners: () => null }));
jest.mock("./useCatalog", () => ({
  useCatalogCounts: () => ({ data: { total: 0, low: 0, out: 0 } }),
  useCatalogSearch: () => ({ data: { pages: [[]] }, isPending: false, hasNextPage: false }),
}));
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
});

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
