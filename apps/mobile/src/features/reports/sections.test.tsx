import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { datesForReportRange } from "@inventory/core/reports/summary";
import type { ReactElement } from "react";
import { useSession } from "@/session/sessionStore";
import { CashMovementsScreen } from "./CashMovementsScreen";
import { ClosingsScreen } from "./ClosingsScreen";
import { DownloadsScreen } from "./DownloadsScreen";
import { StockMovementsScreen } from "./StockMovementsScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => true }));
jest.mock("@/session/secureStorage", () => ({ saveSession: jest.fn(), loadSession: jest.fn(), clearSession: jest.fn(), peekDeviceId: () => null, getDeviceId: async () => "d1" }));
jest.mock("expo-sharing", () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));
const mockFiles: { uri: string; content?: string }[] = [];
jest.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: jest.fn().mockImplementation((dir: string, name: string) => {
    const file: { uri: string; exists: boolean; content?: string; create: jest.Mock; delete: jest.Mock; write: jest.Mock } = {
      uri: `file:///${dir}/${name}`,
      exists: false,
      create: jest.fn(),
      delete: jest.fn(),
      write: jest.fn((text: string) => {
        file.content = text;
      }),
    };
    mockFiles.push(file);
    return file;
  }),
}));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const Sharing = jest.requireMock("expo-sharing") as { shareAsync: jest.Mock };
const ZONE = "America/La_Paz";

const CLOSING = {
  business_day_id: "d1",
  business_date: "2026-12-28",
  opening_cash_amount: "100.00",
  sales_total: "540.00",
  sales_count: 12,
  voided_sales_count: 1,
  cash_sales_total: "400.00",
  qr_sales_total: "100.00",
  transfer_sales_total: "40.00",
  card_sales_total: "0.00",
  cash_movements_in_total: "20.00",
  cash_movements_out_total: "30.00",
  cash_movements_count: 2,
  expected_cash_amount: "490.00",
  opened_at: "2026-12-28T12:00:00Z",
  closed_at: "2026-12-29T01:10:00Z",
  counted_cash_amount: "485.00",
  cash_difference_amount: "-5.00",
  closed_by_user_id: "u2",
  closing_note: "Faltó cambio",
};

function serve(routes: Record<string, unknown>) {
  api.request.mockImplementation(async (path: string) => {
    if (path in routes) {
      const value = routes[path];
      if (value instanceof Error) throw value;
      return value;
    }
    if (path.startsWith("/users")) return { items: [{ id: "u2", full_name: "Luis", email: "luis@x.test" }], total: 1 };
    if (path === "/branches") return { items: [], multi_branch: { active: false, limit: 1 }, can_manage: true };
    return { items: [], total: 0 };
  });
}

function signIn(role = "owner") {
  useSession.setState({
    refreshToken: "r",
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "s1", store_name: "Kiosco Ana", currency: "BOB", locale: "es-BO", country: "BO", timezone: ZONE, branches_count: 1 } as never,
  });
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const callsTo = (path: string) => api.request.mock.calls.filter(([p]) => p === path);

beforeEach(() => {
  jest.clearAllMocks();
  mockFiles.length = 0;
  signIn();
});

describe("Cierres de caja", () => {
  it("lista los días con su diferencia y abre el detalle", async () => {
    serve({ "/store-day/reports": { items: [CLOSING], total: 1 } });
    await renderWith(<ClosingsScreen />);
    expect(await screen.findByText(/Falta/)).toBeTruthy();
    const week = datesForReportRange("7d", new Date(), ZONE);
    expect(callsTo("/store-day/reports")[0][1].query).toMatchObject({ from_date: week.from, to_date: week.to });
    await fireEvent.press(screen.getByTestId("closing-d1"));
    expect(screen.getByTestId("closing-detail-d1")).toBeTruthy();
    expect(screen.getByText("Debía haber")).toBeTruthy();
    expect(await screen.findByText("Luis")).toBeTruthy();
    expect(screen.getByText("Nota: Faltó cambio")).toBeTruthy();
  });

  it("el cajero no los ve", async () => {
    signIn("cashier");
    serve({});
    await renderWith(<ClosingsScreen />);
    expect(screen.getByText("Solo el dueño")).toBeTruthy();
    expect(callsTo("/store-day/reports")).toHaveLength(0);
  });
});

describe("Movimientos de caja", () => {
  it("suma lo que entró y salió, y filtra por tipo", async () => {
    serve({
      "/cash-movements": {
        items: [
          { id: "m1", movement_type: "cash_in", direction: "in", amount: "20.00", note: "Cambio", occurred_at: "2026-12-28T14:00:00Z", voided_at: null, void_reason: null, created_by_user_id: "u2" },
          { id: "m2", movement_type: "expense", direction: "out", amount: "30.00", note: "Bolsas", occurred_at: "2026-12-28T15:00:00Z", voided_at: null, void_reason: null },
        ],
        total: 2,
      },
    });
    await renderWith(<CashMovementsScreen />);
    expect(await screen.findByTestId("cash-report-totals")).toHaveTextContent(/Entró .*20,00 · salió .*30,00/);
    expect(screen.getByText("Gasto · Bolsas")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("section-filter-expense"));
    await waitFor(() => expect(callsTo("/cash-movements").some(([, init]) => init.query.type === "expense")).toBe(true));
  });
});

describe("Movimientos de stock", () => {
  it("pide el día de la tienda en instantes y muestra con cuánto quedó", async () => {
    serve({
      "/stock-movements": {
        items: [{ id: "s1", product_id: "p1", sale_id: "x", movement_type: "sale", quantity_delta: -1, stock_after: 10, reason: null, device_id: null, created_at: new Date().toISOString(), product_name: "Leche Pil" }],
        total: 1,
      },
    });
    await renderWith(<StockMovementsScreen />);
    expect(await screen.findByText("Leche Pil")).toBeTruthy();
    expect(screen.getByText("−1 → 10")).toBeTruthy();
    const query = callsTo("/stock-movements")[0][1].query;
    expect(query.from).toMatch(/T04:00:00\.000Z$/);
    expect(query.to).toMatch(/T03:59:59\.999Z$/);
    await fireEvent.press(screen.getByTestId("stock-report-s1"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/productos/[id]", params: { id: "p1" } });
  });
});

describe("Descargas", () => {
  it("baja el CSV del rango, lo guarda con nombre y abre Compartir", async () => {
    serve({ "/exports/sales.csv": "id,total\n1,10.00\n" });
    await renderWith(<DownloadsScreen />);
    await fireEvent.press(screen.getByTestId("download-sales"));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalled());
    const month = datesForReportRange("month", new Date(), ZONE);
    expect(callsTo("/exports/sales.csv")[0][1]).toMatchObject({ query: { from_date: month.from, to_date: month.to }, headers: { Accept: "text/csv" } });
    const name = month.from === month.to ? `ventas-${month.from}.csv` : `ventas-${month.from}-al-${month.to}.csv`;
    expect(Sharing.shareAsync).toHaveBeenCalledWith(`file:///cache/${name}`, expect.objectContaining({ mimeType: "text/csv" }));
    expect(mockFiles.at(-1)?.content).toBe("id,total\n1,10.00\n");
  });

  it("productos va sin fechas, y el límite del plan vencido se muestra", async () => {
    serve({ "/exports/products.csv": Object.assign(new Error("Ya exportaste este archivo hoy."), { status: 429 }) });
    await renderWith(<DownloadsScreen />);
    await fireEvent.press(screen.getByTestId("download-products"));
    expect(await screen.findByText("Ya exportaste este archivo hoy.")).toBeTruthy();
    expect(callsTo("/exports/products.csv")[0][1].query).toEqual({});
  });
});
