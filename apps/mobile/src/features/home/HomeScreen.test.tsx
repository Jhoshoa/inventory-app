import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useSession } from "@/session/sessionStore";
import { HomeScreen } from "./HomeScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), navigate: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));
let mockTransfers: unknown = undefined;
jest.mock("@/data/queries/transfers", () => ({ useTransferSummary: () => ({ data: mockTransfers, refetch: jest.fn() }) }));
jest.mock("@/features/sync/SessionBanners", () => ({ SessionBanners: () => null }));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };

const SUMMARY = {
  sales_today_total: "150.00",
  sales_today_count: 3,
  products_total: 20,
  low_stock_count: 3,
  out_of_stock_count: 1,
  low_stock_products: [{ id: "p1", name: "Pan", stock: 1 }, { id: "p2", name: "Leche", stock: 0 }, { id: "p3", name: "Arroz", stock: 2 }],
  exchange_rates: [{ source: "Oficial", buy_price: "6.86", sell_price: "6.96" }],
  latest_sales: [
    { id: "s1", total: "28.00", payment_method: "efectivo", created_at: "2026-12-29T14:05:00Z", items: [{ product_name: "Coca Cola 2l", quantity: 2 }] },
    { id: "s2", total: "5.00", payment_method: "qr", created_at: "2026-12-29T13:00:00Z", status: "voided", items: [{ product_name: "Pan", quantity: 1 }] },
  ],
};

function report(total: string) {
  return {
    from_date: "2026-12-29",
    to_date: "2026-12-29",
    first_business_date: "2026-01-01",
    total_sales: total,
    sales_count: 3,
    items_count: 4,
    by_payment_method: [
      { payment_method: "efectivo", total: "100.00", count: 2 },
      { payment_method: "qr", total: "50.00", count: 1 },
      { payment_method: "tarjeta", total: "0", count: 0 },
    ],
    top_products: [],
  };
}

function serve(overrides: Record<string, unknown> = {}) {
  api.request.mockImplementation(async (path: string, init?: { query?: Record<string, string> }) => {
    if (path in overrides) return overrides[path];
    if (path === "/dashboard/summary") return SUMMARY;
    if (path === "/store/locale") return { country: "BO", currency: "BOB", currency_locked: locked, timezone: "America/La_Paz", countries: [{ code: "BO", name: "Bolivia" }] };
    if (path === "/store-day/current") return { status: "open", business_date: "2026-12-29", opened_at: "2026-12-29T12:30:00Z" };
    if (path === "/storefront-requests") return { items: [{ created_at: "2026-12-29T15:00:00Z" }, { created_at: new Date(Date.now() - 25 * 60000).toISOString() }], pending_count: 2, total: 2, limit: 50, offset: 0 };
    // El periodo de hoy vendió 150; el mismo día de la semana pasada, 120.
    if (path === "/reports/sales") return init?.query?.from_date === init?.query?.to_date && init?.query?.from_date !== today() ? report("120.00") : report("150.00");
    return {};
  });
}

let locked = true;

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/La_Paz" }).format(new Date());
}

function signIn(role = "owner") {
  useSession.setState({
    user: { id: "u1", email: "ana@tienda.test", full_name: "Ana Pérez", role, store_id: "s1", store_name: "Tienda Ana", branch_id: "b1", currency: "BOB", locale: "es-BO", timezone: "America/La_Paz" } as never,
  });
}

async function renderWith(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return await render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockTransfers = undefined;
  locked = true;
  signIn();
  serve();
});

describe("Inicio (como la web en el celular)", () => {
  it("arriba la caja y los pedidos; el total con su comparación y los KPIs", async () => {
    await renderWith(<HomeScreen />);
    expect(await screen.findByTestId("home-total")).toHaveTextContent(/Ventas de hoy\s*Bs 150,00/);
    expect(screen.getByTestId("home-cash")).toHaveTextContent(/Caja abierta desde/);
    expect(await screen.findByTestId("home-orders")).toHaveTextContent("2 pedidos");
    await waitFor(() => expect(screen.getByTestId("home-change")).toHaveTextContent(/↑ 25% vs\. el .* pasado/));
    expect(screen.getByTestId("home-kpi-tickets")).toHaveTextContent(/Tickets\s*3\s*Promedio Bs 50,00/);
    expect(screen.getByTestId("home-kpi-items")).toHaveTextContent(/Productos vendidos\s*4\s*Distintos, en 3 ventas/);
    expect(screen.getByTestId("home-kpi-orders")).toHaveTextContent(/El más antiguo hace 25 min/);
  });

  it("cómo te pagaron (sin los de 0), necesita atención y las últimas ventas", async () => {
    await renderWith(<HomeScreen />);
    const payments = await screen.findByTestId("home-payments");
    await waitFor(() => expect(payments).toHaveTextContent(/Efectivo · 2 ventas\s*Bs 100,00/));
    expect(payments).not.toHaveTextContent(/Tarjeta/);
    expect(screen.getByTestId("home-attention-stock")).toHaveTextContent(/3 productos con stock bajo\s*Pan, Leche y 1 más\s*Reponer/);
    await fireEvent.press(screen.getByTestId("home-attention-stock"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/(app)/(tabs)/productos", params: { stock: "low" } });
    expect(screen.getByTestId("home-sale-s1")).toHaveTextContent(/Coca Cola 2l × 2/);
    expect(screen.getByTestId("home-sale-s2")).toHaveTextContent(/Anulada/);
    expect(screen.getByTestId("home-rates")).toHaveTextContent(/Oficial\s*Compra 6.86 · Venta 6.96/);
  });

  it("los descuentos que terminan pronto llevan a Productos › Con descuento", async () => {
    serve({ "/dashboard/summary": { ...SUMMARY, discounts_ending_count: 2, discounts_ending: [{ id: "p1", name: "Yogur" }, { id: "p2", name: "Queso" }] } });
    await renderWith(<HomeScreen />);
    expect(await screen.findByTestId("home-attention-descuentos")).toHaveTextContent(/2 descuentos terminan pronto\s*Yogur y Queso\s*Ver/);
    await fireEvent.press(screen.getByTestId("home-attention-descuentos"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/(app)/(tabs)/productos", params: { stock: "discount" } });
  });

  it("el periodo cambia lo que se pide: 7 días va por fechas", async () => {
    await renderWith(<HomeScreen />);
    await screen.findByTestId("home-total");
    await fireEvent.press(screen.getByTestId("home-period-7d"));
    await waitFor(() => expect(screen.getByTestId("home-total")).toHaveTextContent(/Ventas de los últimos 7 días/));
    const call = api.request.mock.calls.find(([path, init]) => path === "/dashboard/summary" && init?.query?.from_date);
    expect(call?.[1].query.to_date).toBe(today());
  });

  it("antes de la primera caja avisa al dueño del país y la moneda (como la web); al cajero no", async () => {
    locked = false;
    await renderWith(<HomeScreen />);
    expect(await screen.findByTestId("home-locale")).toHaveTextContent(/Tu negocio está en Bolivia: precios en Bs \(BOB\)/);
    await fireEvent.press(screen.getByText("Cambiar país y moneda"));
    expect(mockRouter.push).toHaveBeenCalledWith("/ajustes/pais");
    signIn("cashier");
    await renderWith(<HomeScreen />);
    await screen.findAllByTestId("home-total");
    expect(api.request.mock.calls.filter(([path]) => path === "/store/locale")).toHaveLength(1);
  });

  it("con la moneda fija no avisa nada", async () => {
    await renderWith(<HomeScreen />);
    await screen.findByTestId("home-total");
    await waitFor(() => expect(api.request.mock.calls.some(([path]) => path === "/store/locale")).toBe(true));
    expect(screen.queryByTestId("home-locale")).toBeNull();
  });

  it("transferencias por recibir con el texto de la web", async () => {
    mockTransfers = { incoming: 1 };
    await renderWith(<HomeScreen />);
    expect(await screen.findByTestId("home-transfers")).toHaveTextContent(/Tienes 1 transferencia por recibir/);
  });

  it("sin productos: el dueño puede agregar, el cajero espera", async () => {
    serve({ "/dashboard/summary": { ...SUMMARY, products_total: 0, sales_today_count: 0, latest_sales: [] } });
    await renderWith(<HomeScreen />);
    expect(await screen.findByText("Tu tienda todavía no tiene productos")).toBeTruthy();
    signIn("cashier");
    await renderWith(<HomeScreen />);
    expect(await screen.findByText("La tienda todavía no tiene productos")).toBeTruthy();
  });
});
