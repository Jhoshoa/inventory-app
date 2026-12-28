import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";
import { useSession } from "@/session/sessionStore";
import { MoreScreen } from "./MoreScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), navigate: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
jest.mock("@/data/api", () => ({ api: { request: jest.fn(() => new Promise(() => undefined)) } }));
let mockSync = { pending: 0, conflicts: 0, status: "idle", lastSyncedAt: null as string | null };
jest.mock("@/data/sync/syncEngine", () => {
  const useSyncStatus = Object.assign(() => mockSync, { getState: () => mockSync });
  return { useSyncStatus, flushNow: jest.fn(async () => undefined), syncNow: jest.fn() };
});
jest.mock("@/data/queries/orders", () => ({ usePendingOrders: () => ({ data: 0 }) }));
jest.mock("@/data/queries/transfers", () => ({ useTransferSummary: () => ({ data: undefined }) }));
jest.mock("@/features/products/useCatalog", () => ({ useCatalogCounts: () => ({ data: { total: 18 } }) }));
jest.mock("@/features/sync/SessionBanners", () => ({ SessionBanners: () => null }));
jest.mock("@/session/auth", () => ({ logout: jest.fn(async () => undefined), switchContext: jest.fn() }));

const { openBrowserAsync } = jest.requireMock("expo-web-browser") as { openBrowserAsync: jest.Mock };

function signIn(role: string) {
  useSession.setState({
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "store-a", store_name: "Tienda Ana", branch_id: "b1", stores_count: 1, branches_count: 1 },
    offline: false,
  });
}

async function renderMore() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return render(
    <QueryClientProvider client={client}>
      <MoreScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSync = { pending: 0, conflicts: 0, status: "idle", lastSyncedAt: null };
});

describe("Más", () => {
  it("opens Reportes, and the owner opens the store settings in the app", async () => {
    signIn("owner");
    await renderMore();
    await fireEvent.press(screen.getByTestId("more-reports"));
    expect(mockRouter.push).toHaveBeenCalledWith("/reportes");
    await fireEvent.press(screen.getByTestId("more-settings"));
    expect(mockRouter.push).toHaveBeenCalledWith("/ajustes");
    expect(openBrowserAsync).not.toHaveBeenCalled();
  });

  it("a cashier sees Reportes but not the store settings (like the web)", async () => {
    signIn("cashier");
    await renderMore();
    expect(screen.getByTestId("more-reports")).toBeTruthy();
    expect(screen.queryByTestId("more-settings")).toBeNull();
  });

  it("signing out with unsent sales warns that they would be lost", async () => {
    signIn("owner");
    mockSync = { pending: 2, conflicts: 0, status: "idle", lastSyncedAt: null };
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await renderMore();
    expect(screen.getByText("2 por enviar")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("logout"));
    expect(alert.mock.calls[0][0]).toBe("Hay 2 ventas sin enviar");
    expect(alert.mock.calls[0][1]).toContain("NO se registran");
    alert.mockRestore();
  });
});
