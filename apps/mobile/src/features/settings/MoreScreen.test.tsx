import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";
import { useSession } from "@/session/sessionStore";
import { MoreScreen } from "./MoreScreen";
import { ProfileScreen } from "./ProfileScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), navigate: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("@/data/api", () => {
  class ApiError extends Error {}
  return { api: { request: jest.fn() }, ApiError };
});
let mockSync = { pending: 0, conflicts: 0, status: "idle", lastSyncedAt: null as string | null };
jest.mock("@/data/sync/syncEngine", () => {
  const useSyncStatus = Object.assign(() => mockSync, { getState: () => mockSync });
  return { useSyncStatus, flushNow: jest.fn(async () => undefined), syncNow: jest.fn() };
});
let mockOrders = 0;
jest.mock("@/data/queries/orders", () => ({ usePendingOrders: () => ({ data: mockOrders }) }));
let mockTransfers: unknown = undefined;
jest.mock("@/data/queries/transfers", () => ({ useTransferSummary: () => ({ data: mockTransfers }) }));
jest.mock("@/features/products/useCatalog", () => ({ useCatalogCounts: () => ({ data: { total: 18 } }) }));
jest.mock("@/features/sync/SessionBanners", () => ({ SessionBanners: () => null }));
let mockOnline: boolean | null = true;
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => mockOnline }));
jest.mock("@/session/auth", () => ({ logout: jest.fn(async () => undefined), switchContext: jest.fn(async () => undefined) }));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const { switchContext } = jest.requireMock("@/session/auth") as { switchContext: jest.Mock };

let mockDay: Record<string, unknown> = { status: "open", business_date: "2026-12-29", opened_at: "2026-12-29T18:28:00Z", timezone: "America/La_Paz" };

function signIn(role: string, extra: Record<string, unknown> = {}) {
  useSession.setState({
    user: {
      id: "u1",
      email: "ana@tienda.test",
      full_name: "Ana Pérez",
      role,
      store_id: "store-a",
      store_name: "Tienda Ana",
      branch_id: "b1",
      branch_name: "Central",
      stores_count: 1,
      branches_count: 1,
      subscription_status: "active",
      timezone: "America/La_Paz",
      ...extra,
    },
    offline: false,
  });
}

function renderWith(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSync = { pending: 0, conflicts: 0, status: "idle", lastSyncedAt: null };
  mockOrders = 0;
  mockTransfers = undefined;
  mockOnline = true;
  mockDay = { status: "open", business_date: "2026-12-29", opened_at: "2026-12-29T18:28:00Z", timezone: "America/La_Paz" };
  api.request.mockImplementation(async (path: string) => {
    if (path === "/store-day/current") return mockDay;
    if (path === "/store-day/current/closing-preview") return { expected_cash_amount: "31.00" };
    if (path === "/me/memberships") return { items: [{ store_id: "store-a", store_name: "Tienda Ana", role: "owner", unavailable_reason: null }, { store_id: "store-b", store_name: "Kiosco Beto", role: "cashier", unavailable_reason: null }] };
    if (path === "/branches") return { items: [{ id: "b1", name: "Central" }, { id: "b2", name: "Norte" }] };
    if (path === "/auth/forgot-password") return { message: "ok" };
    return new Promise(() => undefined);
  });
});

describe("Más (como la web en el celular)", () => {
  it("el dueño ve la caja abierta con el efectivo esperado, el menú y su cuenta", async () => {
    signIn("owner");
    mockOrders = 3;
    await renderWith(<MoreScreen />);
    expect(await screen.findByText("Caja abierta")).toBeTruthy();
    expect(await screen.findByText("Desde 14:28 · Efectivo esperado Bs 31,00")).toBeTruthy();
    expect(screen.getByText("Lo que te piden desde el catálogo")).toBeTruthy();
    expect(screen.getByText("Ventas, cierres de caja y descargas")).toBeTruthy();
    expect(screen.getByText("Tienda, precios, catálogo y equipo")).toBeTruthy();
    expect(screen.getByLabelText("3 sin responder")).toBeTruthy();
    expect(screen.getByText("ana@tienda.test · Dueño de Tienda Ana")).toBeTruthy();
    expect(screen.getByText("Plan Suscripto")).toBeTruthy();
    // Con una sola tienda y sucursal no hay nada que cambiar; ni Transferencias sin Multi-sucursal.
    expect(screen.queryByTestId("more-switch")).toBeNull();
    expect(screen.queryByTestId("more-transferencias")).toBeNull();
    // Ya no manda a la web.
    expect(screen.queryByText("Abrir en la web")).toBeNull();
  });

  it("cada fila abre su pantalla en la app", async () => {
    signIn("owner");
    await renderWith(<MoreScreen />);
    const routes: [string, string][] = [
      ["more-cash", "/caja"],
      ["more-pedidos", "/pedidos"],
      ["more-reportes", "/reportes"],
      ["more-configuracion", "/ajustes"],
      ["more-profile", "/ajustes/perfil"],
    ];
    for (const [id, href] of routes) {
      await fireEvent.press(screen.getByTestId(id));
      expect(mockRouter.push).toHaveBeenLastCalledWith(href);
    }
  });

  it("el cajero: sin Configuración, sus textos y la caja cerrada sin monto", async () => {
    signIn("cashier");
    mockDay = { status: "closed", business_date: "2026-12-29", opened_at: null };
    await renderWith(<MoreScreen />);
    expect(await screen.findByText("Caja cerrada")).toBeTruthy();
    expect(screen.getByText("El dueño la abre para vender")).toBeTruthy();
    expect(screen.queryByTestId("more-configuracion")).toBeNull();
    expect(screen.getByText("Ventas y movimientos de stock")).toBeTruthy();
    expect(screen.getByTestId("more-profile")).toBeTruthy();
    expect(api.request).not.toHaveBeenCalledWith("/store-day/current/closing-preview", expect.anything());
  });

  it("Transferencias aparece con lo que llega por recibir", async () => {
    signIn("owner", { branches_count: 2 });
    mockTransfers = { incoming: 2, outgoing: 0, drafts: 0, can_send: true };
    await renderWith(<MoreScreen />);
    expect(screen.getByTestId("more-transferencias")).toBeTruthy();
    expect(screen.getByLabelText("2 por recibir")).toBeTruthy();
  });

  it("con varias tiendas, una tarjeta abre la hoja para cambiar", async () => {
    signIn("owner", { stores_count: 2 });
    await renderWith(<MoreScreen />);
    expect(screen.getByText("Estás en Tienda Ana · 2 tiendas")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("more-switch"));
    await fireEvent.press(await screen.findByTestId("more-store-store-b"));
    expect(switchContext).toHaveBeenCalledWith("store-b", null);
    expect(screen.queryByTestId("more-store-store-a")).toBeNull();
  });

  it("con varias sucursales, cambia de sucursal", async () => {
    signIn("owner", { branches_count: 2 });
    await renderWith(<MoreScreen />);
    expect(screen.getByText("Estás en Tienda Ana · Central · 2 sucursales")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("more-switch"));
    await fireEvent.press(await screen.findByTestId("more-branch-b2"));
    expect(switchContext).toHaveBeenCalledWith("store-a", "b2");
  });

  it("cerrar sesión con ventas sin enviar avisa que se perderían", async () => {
    signIn("owner");
    mockSync = { pending: 2, conflicts: 0, status: "idle", lastSyncedAt: null };
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await renderWith(<MoreScreen />);
    expect(screen.getByText("2 por enviar")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("logout"));
    expect(alert.mock.calls[0][0]).toBe("Hay 2 ventas sin enviar");
    expect(alert.mock.calls[0][1]).toContain("NO se registran");
    alert.mockRestore();
  });
});

describe("Mi perfil", () => {
  it("muestra nombre, rol, correo, manda el enlace de la contraseña y lleva a borrar la cuenta", async () => {
    signIn("cashier");
    await renderWith(<ProfileScreen />);
    expect(screen.getByText("Ana Pérez")).toBeTruthy();
    expect(screen.getByText("AP", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText("Cajero · Tienda Ana")).toBeTruthy();
    expect(screen.getByTestId("profile-email")).toHaveTextContent("ana@tienda.test");
    await fireEvent.press(screen.getByTestId("profile-password"));
    expect(api.request).toHaveBeenCalledWith("/auth/forgot-password", { method: "POST", body: { email: "ana@tienda.test" }, auth: false });
    expect(await screen.findByText("Revisa tu correo y sigue el enlace para elegir una nueva.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("profile-delete-account"));
    expect(mockRouter.push).toHaveBeenCalledWith("/borrar-cuenta");
  });

  it("sin internet no se puede pedir el enlace", async () => {
    signIn("owner");
    mockOnline = false;
    await renderWith(<ProfileScreen />);
    expect(screen.getByText("Necesita internet para enviarte el enlace.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("profile-password"));
    expect(api.request).not.toHaveBeenCalledWith("/auth/forgot-password", expect.anything());
  });
});
