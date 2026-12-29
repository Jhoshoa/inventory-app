import { makeSale } from "@inventory/core/sales/fixtures";
import { businessDateKey, dayHeading } from "@inventory/core/sales/list";
import type { Sale } from "@inventory/core/sales/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Share } from "react-native";
import { salesListPath, voidSaleRequest } from "@/data/queries/sales";
import { useSession } from "@/session/sessionStore";
import { SaleDetailScreen } from "./SaleDetailScreen";
import { SalesScreen } from "./SalesScreen";
import { quickRanges, saleOriginLabel, salesRows } from "./salesView";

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
let mockSync = { pending: 0, conflicts: 0 };
jest.mock("@/data/sync/syncEngine", () => ({ syncNow: jest.fn(), useSyncStatus: () => mockSync }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: jest.fn(() => true) }));
jest.mock("@shopify/flash-list", () => {
  const { FlatList } = jest.requireActual("react-native");
  return { FlashList: FlatList };
});

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const { syncNow } = jest.requireMock("@/data/sync/syncEngine") as { syncNow: jest.Mock };
const { useIsOnline } = jest.requireMock("@/features/sync/useConnection") as { useIsOnline: jest.Mock };

// Las ventas de la prueba son de hoy en La Paz (14:10 y 13:00 UTC caen el mismo día allá).
const TODAY = businessDateKey(new Date(), "America/La_Paz");
const today = makeSale({ id: "s-today-0000-0000", created_at: `${TODAY}T14:10:00Z` });
const earlier = makeSale({ id: "s-today-1111-0000", created_at: `${TODAY}T13:00:00Z`, status: "voided", total: "10.00", void_reason: "Venta duplicada", voided_at: `${TODAY}T13:30:00Z`, voided_by_name: "Ana" });
let detail: Sale = makeSale({ id: "s-detail-0000-0000", can_void: true });
let failVoid: { status: number; message: string } | null = null;
const calls: { path: string; method?: string; body?: unknown; query?: Record<string, unknown> }[] = [];

function fakeApi(path: string, options: { method?: string; body?: unknown; query?: Record<string, unknown> } = {}) {
  calls.push({ path, method: options.method, body: options.body, query: options.query });
  const { ApiError } = jest.requireActual("@/data/api/errors");
  if (path.startsWith("/sales?")) {
    return Promise.resolve({ items: [today, earlier], total: 2, limit: 50, offset: 0, from_date: TODAY, to_date: TODAY, timezone: "America/La_Paz", first_business_date: TODAY });
  }
  if (path === "/reports/sales") {
    return Promise.resolve({ total_sales: "46.20", sales_count: 1, by_payment_method: [{ payment_method: "efectivo", total: "46.20", count: 1 }] });
  }
  if (path === "/sales" && options.query?.status === "voided") return Promise.resolve({ items: [], total: 1, limit: 1, offset: 0 });
  if (path === `/sales/${detail.id}/void`) {
    if (failVoid) return Promise.reject(new ApiError(failVoid.message, failVoid.status, "http"));
    return Promise.resolve({ ...detail, status: "voided", void_reason: (options.body as { reason: string }).reason, voided_by_name: "Ana", voided_at: "2026-11-12T15:00:00Z" });
  }
  if (path === `/sales/${detail.id}`) return Promise.resolve(detail);
  return Promise.reject(new Error(`sin respuesta para ${path}`));
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function signIn(role = "owner") {
  useSession.setState({
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "store-a", store_name: "Tienda Ana", branch_id: "b1", currency: "BOB", locale: "es-BO", country: "BO", timezone: "America/La_Paz" },
  });
}

beforeEach(() => {
  calls.length = 0;
  failVoid = null;
  mockSync = { pending: 0, conflicts: 0 };
  detail = makeSale({ id: "s-detail-0000-0000", can_void: true });
  mockParams = {};
  jest.clearAllMocks();
  useIsOnline.mockReturnValue(true);
  api.request.mockImplementation(fakeApi);
  signIn();
});

describe("lo que arma la pantalla", () => {
  it("pide la página con el rango y el estado", () => {
    expect(salesListPath({ from_date: "2026-11-10", to_date: "2026-11-12", status: "voided" }, 50)).toBe(
      "/sales?from_date=2026-11-10&to_date=2026-11-12&status=voided&limit=50&offset=50",
    );
    expect(voidSaleRequest("s1", "  Cliente devolvió ")).toEqual({ path: "/sales/s1/void", body: { reason: "Cliente devolvió" } });
  });

  it("el primer día de la tienda no hay 'Ayer'", () => {
    expect(quickRanges("2026-11-12", "2026-11-12").map((chip) => chip.value)).toEqual(["today", "week"]);
    expect(quickRanges("2026-11-12", null).map((chip) => chip.value)).toEqual(["today", "yesterday", "week"]);
  });

  it("dice desde qué equipo se hizo, sin inventar que fue sin conexión", () => {
    expect(saleOriginLabel("web-pos", "dev-1")).toBe("En línea");
    expect(saleOriginLabel(null, null)).toBe("En línea");
    expect(saleOriginLabel("dev-1", "dev-1")).toBe("En este celular");
    expect(saleOriginLabel("dev-2", "dev-1")).toBe("En otro equipo");
  });

  it("agrupa por día con el total de las completadas", () => {
    const rows = salesRows([today, earlier], "America/La_Paz");
    expect(rows[0]).toEqual({ kind: "day", date: TODAY, total: 46.2, count: 2 });
    expect(rows).toHaveLength(3);
  });
});

describe("Ventas", () => {
  it("muestra el total del rango, el día y cada venta; tocar abre el detalle", async () => {
    await renderWith(<SalesScreen />);
    expect(await screen.findByTestId("sales-summary")).toHaveTextContent(/Bs\s?46,20/);
    expect(screen.getByText("1 anulada (no suma)")).toBeTruthy();
    expect(screen.getByText(dayHeading(TODAY).toUpperCase())).toBeTruthy();
    expect(screen.getByLabelText(/Venta de Bs\s?10,00 a las 09:00, anulada/)).toBeTruthy();
    // Primer día de la tienda: no hay "Ayer".
    expect(screen.queryByTestId("range-yesterday")).toBeNull();
    await fireEvent.press(screen.getByTestId(`sale-${today.id}`));
    expect(mockRouter.push).toHaveBeenCalledWith(`/ventas/${today.id}`);
  });

  it("como la web: el rango y las ventas en el resumen, las anuladas en su chip", async () => {
    await renderWith(<SalesScreen />);
    expect(await screen.findByTestId("sales-summary")).toHaveTextContent(/^Hoy · \d+ ventas?/);
    await waitFor(() => expect(screen.getByTestId("status-voided")).toHaveTextContent("Anuladas · 1"));
    expect(screen.queryByTestId("sales-dates")).toBeNull();
    await fireEvent.press(screen.getByTestId("range-custom"));
    expect(screen.getByTestId("sales-from")).toBeTruthy();
    expect(screen.getByTestId("sales-to")).toBeTruthy();
  });

  it("el filtro de estado se manda a la API", async () => {
    await renderWith(<SalesScreen />);
    await screen.findByTestId("sales-summary");
    await fireEvent.press(screen.getByTestId("status-voided"));
    await waitFor(() => expect(calls.some((call) => call.path.includes("status=voided&limit=50"))).toBe(true));
  });

  it("avisa de las ventas del teléfono que no se aceptaron", async () => {
    mockSync = { pending: 0, conflicts: 2 };
    await renderWith(<SalesScreen />);
    expect(await screen.findByText("2 ventas por revisar")).toBeTruthy();
  });

  it("sin conexión no inventa una lista", async () => {
    useIsOnline.mockReturnValue(false);
    await renderWith(<SalesScreen />);
    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

describe("detalle de la venta", () => {
  it("muestra productos, descuento y pago, y comparte el recibo", async () => {
    mockParams = { id: detail.id };
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    await renderWith(<SaleDetailScreen />);
    expect(await screen.findByTestId("sale-total")).toHaveTextContent(/Bs\s?46,20/);
    expect(screen.getByText("Coca Cola 2l")).toBeTruthy();
    expect(screen.getByText("Descuento de producto")).toBeTruthy();
    expect(screen.getByText("En línea")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("sale-share"));
    expect(share.mock.calls[0][0].message).toContain("Total: Bs 46,20 · Efectivo");
    share.mockRestore();
  });

  it("anular pide la razón y el stock vuelve", async () => {
    mockParams = { id: detail.id };
    await renderWith(<SaleDetailScreen />);
    await fireEvent.press(await screen.findByTestId("sale-void"));
    expect(screen.getByText("Las 5 unidades vuelven al stock (a sus mismos lotes) y la venta queda como anulada en reportes. No se puede deshacer.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("void-confirm"));
    expect(await screen.findByText("La razón es requerida.")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    await fireEvent.press(screen.getByText("Cliente devolvió"));
    await fireEvent.press(screen.getByTestId("void-confirm"));
    expect(await screen.findByText("Venta anulada. El stock volvió a sus lotes.")).toBeTruthy();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ reason: "Cliente devolvió" });
    expect(screen.getByText("Razón: Cliente devolvió")).toBeTruthy();
    expect(screen.queryByTestId("sale-void")).toBeNull();
    // Ya anulada, no se comparte un recibo que parecería válido.
    expect(screen.queryByTestId("sale-share")).toBeNull();
    expect(syncNow).toHaveBeenCalled();
  });

  it("si ya la anularon en otro equipo, avisa y la vuelve a leer", async () => {
    mockParams = { id: detail.id };
    failVoid = { status: 409, message: "La venta ya fue anulada" };
    await renderWith(<SaleDetailScreen />);
    await fireEvent.press(await screen.findByTestId("sale-void"));
    await fireEvent.press(screen.getByText("Venta duplicada"));
    await fireEvent.press(screen.getByTestId("void-confirm"));
    expect(await screen.findByText("La venta ya fue anulada")).toBeTruthy();
    await waitFor(() => expect(calls.filter((call) => call.path === `/sales/${detail.id}`)).toHaveLength(2));
  });

  it("sin permiso de la API no ofrece anular", async () => {
    detail = makeSale({ id: "s-detail-0000-0000", can_void: false });
    mockParams = { id: detail.id };
    signIn("cashier");
    await renderWith(<SaleDetailScreen />);
    await screen.findByTestId("sale-total");
    expect(screen.queryByTestId("sale-void")).toBeNull();
  });
});
