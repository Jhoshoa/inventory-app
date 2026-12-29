import { makeList, makeRequest } from "@inventory/core/orders/fixtures";
import type { StorefrontRequestResponse } from "@inventory/core/orders/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Alert, Linking, Share } from "react-native";
import { orderChangeRequest, ordersQuery } from "@/data/queries/orders";
import { usePosCart } from "@/features/pos/cartStore";
import { usePosOrder } from "@/features/pos/orderStore";
import { useSession } from "@/session/sessionStore";
import { OrderDetailScreen } from "./OrderDetailScreen";
import { OrdersScreen } from "./OrdersScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), navigate: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));
jest.mock("@/data/api", () => {
  const { ApiError } = jest.requireActual("@/data/api/errors");
  return { api: { request: jest.fn() }, ApiError };
});
jest.mock("@/data/sync/syncEngine", () => ({ syncNow: jest.fn(), useSyncStatus: () => ({ pending: 0, conflicts: 0 }) }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: jest.fn(() => true) }));
jest.mock("@/data/db/database", () => ({ openCatalog: jest.fn() }));
jest.mock("@shopify/flash-list", () => {
  const { FlatList } = jest.requireActual("react-native");
  return { FlashList: FlatList };
});

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const { openCatalog } = jest.requireMock("@/data/db/database") as { openCatalog: jest.Mock };

function product(id: string, name: string, stock: number) {
  return {
    id,
    name,
    price: "10.00",
    stock,
    unit: "unidad",
    qrCode: null,
    discountType: null,
    discountValue: "0",
    effectivePrice: "10.00",
    locations: [],
  };
}

let order: StorefrontRequestResponse = makeRequest();
const calls: { path: string; method?: string; body?: unknown; query?: Record<string, unknown> }[] = [];

function fakeApi(path: string, options: { method?: string; body?: unknown; query?: Record<string, unknown> } = {}) {
  calls.push({ path, method: options.method, body: options.body, query: options.query });
  if (path === "/storefront-requests" && !options.method) return Promise.resolve(makeList(emptyList ? [] : [order]));
  if (path === `/storefront-requests/${order.id}/status`) {
    order = { ...order, status: (options.body as { status: StorefrontRequestResponse["status"] }).status };
    return Promise.resolve(order);
  }
  if (path === `/storefront-requests/${order.id}/payment`) {
    order = { ...order, payment_confirmed: (options.body as { payment_confirmed: boolean }).payment_confirmed };
    return Promise.resolve(order);
  }
  if (path === "/store") return Promise.resolve({ storefront_enabled: !!storeSlug, storefront_slug: storeSlug });
  return Promise.reject(new Error(`sin respuesta para ${path}`));
}

let storeSlug: string | null = null;
let emptyList = false;

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  calls.length = 0;
  storeSlug = null;
  emptyList = false;
  order = makeRequest();
  mockParams = {};
  jest.clearAllMocks();
  api.request.mockImplementation(fakeApi);
  useSession.setState({
    user: { id: "u1", email: "ana@tienda.test", role: "owner", store_id: "store-a", store_name: "Tienda Ana", branch_id: "b1", currency: "BOB", locale: "es-BO", country: "BO" },
  });
  usePosCart.setState({ items: [] });
  usePosOrder.setState({ order: null });
  openCatalog.mockResolvedValue({
    getById: jest.fn(async (id: string) => ({ "p-1": product("p-1", "Coca Cola 2l", 10), "p-2": product("p-2", "Pan de batalla", 5), "p-3": null })[id] ?? null),
  });
});

describe("pedidos de la vitrina", () => {
  it("los pedidos se piden por pestaña y los cambios a su ruta", () => {
    expect(ordersQuery("pending", 30)).toEqual({ limit: 30, offset: 30, status: "pending" });
    expect(ordersQuery("all", 0)).toEqual({ limit: 30, offset: 0 });
    expect(orderChangeRequest({ id: "r1", paymentConfirmed: true })).toEqual({ path: "/storefront-requests/r1/payment", body: { payment_confirmed: true } });
  });

  it("abre en Pendientes con los conteos y el pedido", async () => {
    await renderWith(<OrdersScreen />);
    expect(await screen.findByText("María Choque")).toBeTruthy();
    expect(screen.getByLabelText("Pendientes, 2")).toBeTruthy();
    // Como la web: los cerrados no llevan número (solo crecen); el resto sí, en la ficha.
    expect(screen.getByLabelText("Cerrados")).toBeTruthy();
    expect(screen.getByTestId("orders-pending")).toHaveTextContent("Pendientes · 2");
    expect(screen.getByText("Lo que te piden desde tu catálogo")).toBeTruthy();
    expect(calls[0].query).toMatchObject({ status: "pending" });
    await fireEvent.press(screen.getByTestId("orders-closed"));
    await waitFor(() => expect(calls.some((call) => call.query?.status === "closed")).toBe(true));
  });

  it("sin pedidos: como la web, invita a compartir el catálogo (o a activarlo)", async () => {
    emptyList = true;
    storeSlug = "tienda-ana";
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    await renderWith(<OrdersScreen />);
    expect(await screen.findByText("No tienes pedidos por responder")).toBeTruthy();
    expect(screen.getByText("Comparte tu catálogo para que te lleguen pedidos.")).toBeTruthy();
    await fireEvent.press(await screen.findByText("Compartir link"));
    expect(share).toHaveBeenCalledWith({ message: expect.stringContaining("/t/tienda-ana") });
  });

  it("WhatsApp abre con el pedido escrito y sugiere marcar contactado", async () => {
    mockParams = { id: order.id };
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await renderWith(<OrderDetailScreen />);
    expect(await screen.findByTestId("order-total")).toHaveTextContent(/Bs\s?56,00/);
    expect(screen.getByText("Envío a domicilio")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("order-whatsapp"));
    const href = open.mock.calls[0][0];
    expect(href.startsWith("https://wa.me/59170011122?text=")).toBe(true);
    expect(decodeURIComponent(href)).toContain("Hola María Choque, te escribo de Tienda Ana por tu pedido:");
    expect(decodeURIComponent(href)).toContain("Total: Bs 56,00");
    await fireEvent.press(await screen.findByText("Marcar como contactado"));
    expect(await screen.findByText("Pedido marcado como contactado")).toBeTruthy();
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ status: "contacted" });
    open.mockRestore();
  });

  it("marca el pago recibido", async () => {
    mockParams = { id: order.id };
    await renderWith(<OrderDetailScreen />);
    await fireEvent(await screen.findByTestId("order-paid"), "valueChange", true);
    expect(await screen.findByText("Pagado")).toBeTruthy();
    expect(screen.getAllByText("Pago recibido")).toHaveLength(2);
    expect(calls.find((call) => call.path.endsWith("/payment"))?.body).toEqual({ payment_confirmed: true });
  });

  it("Cobrar en Vender arma la venta con el catálogo y avisa lo que no entró", async () => {
    mockParams = { id: order.id };
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await renderWith(<OrderDetailScreen />);
    await fireEvent.press(await screen.findByTestId("order-charge"));
    await waitFor(() => expect(mockRouter.navigate).toHaveBeenCalledWith("/vender"));
    const items = usePosCart.getState().items.map((item) => [item.product.id, item.quantity]);
    // Pan: pidieron 20, hay 5. Aceite: ya no está en el catálogo.
    expect(items).toEqual([
      ["p-1", 2],
      ["p-2", 5],
    ]);
    expect(usePosOrder.getState().order).toEqual({ id: order.id, customerName: "María Choque" });
    expect(alert.mock.calls[0][1]).toContain("Pan de batalla: pidieron 20, solo hay 5.");
    expect(alert.mock.calls[0][1]).toContain("Aceite Fino 1l ya no está en tu catálogo; no se agregó.");
    alert.mockRestore();
  });

  it("si en Vender ya hay una venta, pregunta antes de reemplazarla", async () => {
    mockParams = { id: order.id };
    usePosCart.setState({ items: [{ product: { ...product("x", "Otra", 3), qr_code: null, discount_type: null, discount_value: "0", effective_price: "10.00", locations: [] }, quantity: 1 }] });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await renderWith(<OrderDetailScreen />);
    await fireEvent.press(await screen.findByTestId("order-charge"));
    expect(alert.mock.calls[0][0]).toBe("¿Cambiar la venta actual?");
    expect(usePosCart.getState().items[0].product.id).toBe("x");
    alert.mockRestore();
  });

  it("un pedido cerrado no se cobra", async () => {
    order = makeRequest({ status: "closed" });
    mockParams = { id: order.id };
    await renderWith(<OrderDetailScreen />);
    await screen.findByTestId("order-total");
    expect(screen.queryByTestId("order-charge")).toBeNull();
  });
});

describe("la venta del pedido", () => {
  it("se vacía al cambiar de sucursal", () => {
    usePosCart.setState({ items: [{ product: { ...product("x", "Otra", 3), qr_code: null, discount_type: null, discount_value: "0", effective_price: "10.00", locations: [] }, quantity: 1 }] });
    usePosOrder.setState({ order: { id: "r1", customerName: "María" } });
    const user = useSession.getState().user!;
    useSession.getState().setUser({ ...user, branch_id: "b2" });
    expect(usePosCart.getState().items).toHaveLength(0);
    expect(usePosOrder.getState().order).toBeNull();
  });
});
