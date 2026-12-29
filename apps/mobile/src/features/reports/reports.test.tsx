import { makeReport } from "@inventory/core/reports/fixtures";
import { datesForReportRange, previousRange } from "@inventory/core/reports/summary";
import type { SalesReport } from "@inventory/core/reports/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { loadSalesReport, salesReportPath } from "@/data/queries/reports";
import { useSession } from "@/session/sessionStore";
import { ReportsScreen } from "./ReportsScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), navigate: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
jest.mock("@/data/api", () => {
  const { ApiError } = jest.requireActual("@/data/api/errors");
  return { api: { request: jest.fn() }, ApiError };
});
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: jest.fn(() => true) }));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const { useIsOnline } = jest.requireMock("@/features/sync/useConnection") as { useIsOnline: jest.Mock };
const { openBrowserAsync } = jest.requireMock("expo-web-browser") as { openBrowserAsync: jest.Mock };

const ZONE = "America/La_Paz";
const calls: { path: string; query?: Record<string, unknown> }[] = [];
let reportFor: (from: string, to: string, all: boolean) => SalesReport | "400" = () => "400";
let consolidated = true;

function fakeApi(path: string, options: { query?: Record<string, unknown> } = {}) {
  calls.push({ path, query: options.query });
  const { ApiError } = jest.requireActual("@/data/api/errors");
  if (path.startsWith("/reports/sales?")) {
    const query = new URLSearchParams(path.split("?")[1]);
    const result = reportFor(query.get("from_date")!, query.get("to_date")!, query.get("branch") === "all");
    if (result === "400") return Promise.reject(new ApiError("Fecha anterior a la apertura", 400, "http"));
    return Promise.resolve(result);
  }
  if (path === "/sales") return Promise.resolve({ items: [], total: 3, limit: 1, offset: 0 });
  if (path === "/branches") {
    return Promise.resolve({
      consolidated_reports: consolidated,
      items: [
        { id: "b1", name: "Principal", is_active: true },
        { id: "b2", name: "Centro", is_active: true },
      ],
    });
  }
  return Promise.reject(new Error(`sin respuesta para ${path}`));
}

/** El reporte "de verdad": el rango pedido; el período anterior vendió 7936 (↑ 6%). */
function standardReports(from: string, to: string, all: boolean): SalesReport {
  // Los rangos de la pantalla terminan hoy; el período anterior termina antes.
  const previous = to < datesForReportRange("today", new Date(), ZONE).to;
  return makeReport({
    from_date: from,
    to_date: to,
    first_business_date: "2020-01-01",
    total_sales: previous ? "7936.00" : "8412.00",
    top_products: Array.from({ length: 12 }, (_, index) => ({
      product_id: `p-${index}`,
      product_name: index === 0 ? "Pan de batalla" : `Producto ${index}`,
      quantity: 420 - index * 10,
      total: "210.00",
    })),
    by_branch: all
      ? [
          { branch_id: "b1", name: "Principal", total_sales: "6309.00", sales_count: 180 },
          { branch_id: "b2", name: "Centro", total_sales: "2103.00", sales_count: 61 },
        ]
      : null,
  });
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function signIn(role: string, branches = 2) {
  useSession.setState({
    user: {
      id: "u1",
      email: "ana@tienda.test",
      role,
      store_id: "store-a",
      store_name: "Tienda Ana",
      branch_id: "b1",
      branch_name: "Principal",
      branches_count: branches,
      currency: "BOB",
      locale: "es-BO",
      country: "BO",
      timezone: ZONE,
    },
  });
}

beforeEach(() => {
  calls.length = 0;
  consolidated = true;
  reportFor = standardReports;
  jest.clearAllMocks();
  useIsOnline.mockReturnValue(true);
  api.request.mockImplementation(fakeApi);
  signIn("owner");
});

describe("loading the report", () => {
  it("asks the period, compares with the one before and counts voided in the branch", async () => {
    expect(salesReportPath({ from: "2026-11-04", to: "2026-11-10", all: true })).toBe(
      "/reports/sales?from_date=2026-11-04&to_date=2026-11-10&branch=all",
    );
    const week = datesForReportRange("7d", new Date(), ZONE);
    const before = previousRange(week.from, week.to);
    const result = await loadSalesReport({ ...week, all: false });
    expect(result).toMatchObject({ kind: "report", comparison: { percent: 6, label: "vs. semana anterior" }, voided: 3 });
    expect(calls.map((call) => call.path)).toEqual([
      `/reports/sales?from_date=${week.from}&to_date=${week.to}`,
      `/reports/sales?from_date=${before.from}&to_date=${before.to}`,
      "/sales",
    ]);
    expect(calls[2].query).toMatchObject({ status: "voided", from_date: week.from, to_date: week.to });
  });

  it("does not compare before the opening day, nor count voided across all branches", async () => {
    reportFor = (from, to) => makeReport({ from_date: from, to_date: to, first_business_date: "2026-11-01" });
    const result = await loadSalesReport({ from: "2026-11-04", to: "2026-11-10", all: true });
    expect(result).toMatchObject({ kind: "report", comparison: null, voided: null });
    expect(calls).toHaveLength(1);
  });

  it("a 400 means the store was not open yet", async () => {
    reportFor = () => "400";
    await expect(loadSalesReport({ from: "2020-01-01", to: "2020-01-07", all: false })).resolves.toEqual({ kind: "before-opening" });
  });
});

describe("Reportes", () => {
  it("shows what was sold, the comparison, ticket, voided, methods and the top 10", async () => {
    await renderWith(<ReportsScreen />);
    expect(await screen.findByTestId("report-total")).toHaveTextContent(/Bs\s?8\.412,00/);
    expect(screen.getByText("Vendiste hoy")).toBeTruthy();
    // items_count son líneas, no unidades: no se muestra como "artículos".
    expect(screen.getByText("241 ventas")).toBeTruthy();
    expect(screen.queryByText(/artículos/)).toBeNull();
    expect(screen.getByTestId("report-comparison")).toHaveTextContent("6% vs. el día anterior");
    expect(screen.getByTestId("report-ticket")).toHaveTextContent(/Bs\s?34,90/);
    expect(screen.getByTestId("report-voided")).toHaveTextContent("3");
    // Efectivo (60%) antes que QR (29%); tarjeta en cero no aparece.
    expect(screen.getByLabelText(/^Efectivo, 150 ventas: Bs\s?5\.020,00, 60%$/)).toBeTruthy();
    expect(screen.getByLabelText(/^QR, 70 ventas/)).toBeTruthy();
    expect(screen.queryByText("Tarjeta")).toBeNull();
    expect(screen.getByLabelText(/^1\. Pan de batalla: 420 unidades/)).toBeTruthy();
    expect(screen.getByLabelText(/^10\. Producto 9/)).toBeTruthy();
    expect(screen.queryByLabelText(/^11\. /)).toBeNull();
  });

  it("the chips ask the API for their dates", async () => {
    await renderWith(<ReportsScreen />);
    await screen.findByTestId("report-total");
    await fireEvent.press(screen.getByTestId("report-range-7d"));
    const week = datesForReportRange("7d", new Date(), ZONE);
    expect(await screen.findByText("vs. semana anterior", { exact: false })).toBeTruthy();
    const before = previousRange(week.from, week.to);
    expect(calls.some((call) => call.path === `/reports/sales?from_date=${week.from}&to_date=${week.to}`)).toBe(true);
    expect(calls.some((call) => call.path === `/reports/sales?from_date=${before.from}&to_date=${before.to}`)).toBe(true);
  });

  it("Fechas opens Desde / Hasta like the web", async () => {
    await renderWith(<ReportsScreen />);
    await screen.findByTestId("report-total");
    expect(screen.queryByTestId("report-dates")).toBeNull();
    await fireEvent.press(screen.getByTestId("report-range-custom"));
    expect(screen.getByTestId("report-from")).toBeTruthy();
    expect(screen.getByTestId("report-to")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-range-today"));
    expect(screen.queryByTestId("report-dates")).toBeNull();
  });

  it("the owner with consolidated reports can see all branches together", async () => {
    await renderWith(<ReportsScreen />);
    await fireEvent.press(await screen.findByTestId("report-scope-all"));
    expect(await screen.findByTestId("report-branches")).toBeTruthy();
    expect(screen.getByLabelText(/^Centro, 61 ventas: Bs\s?2\.103,00, 25%$/)).toBeTruthy();
    // Con todas juntas las anuladas no se cuentan (la web tampoco).
    expect(screen.getByTestId("report-voided")).toHaveTextContent("—");
    expect(calls.some((call) => call.path.endsWith("&branch=all"))).toBe(true);
  });

  it("without consolidated reports in the plan there is no switch", async () => {
    consolidated = false;
    await renderWith(<ReportsScreen />);
    await screen.findByTestId("report-total");
    await waitFor(() => expect(calls.some((call) => call.path === "/branches")).toBe(true));
    expect(screen.queryByTestId("report-scope-all")).toBeNull();
  });

  it("other roles do not even ask for the branches", async () => {
    signIn("cashier");
    await renderWith(<ReportsScreen />);
    await screen.findByTestId("report-total");
    expect(screen.queryByTestId("report-scope-all")).toBeNull();
    expect(calls.some((call) => call.path === "/branches")).toBe(false);
  });

  it("without sales it offers to go sell", async () => {
    reportFor = (from, to) => makeReport({ from_date: from, to_date: to, total_sales: "0", sales_count: 0, items_count: 0, by_payment_method: [], top_products: [] });
    await renderWith(<ReportsScreen />);
    expect(await screen.findByText("Sin ventas en este rango")).toBeTruthy();
    expect(screen.getByTestId("report-ticket")).toHaveTextContent(/Bs\s?0,00/);
    await fireEvent.press(screen.getByText("Ir a Vender"));
    expect(mockRouter.navigate).toHaveBeenCalledWith("/vender");
  });

  it("before the opening day it says so instead of an error", async () => {
    reportFor = () => "400";
    await renderWith(<ReportsScreen />);
    expect(await screen.findByTestId("report-before-opening")).toBeTruthy();
  });

  it("notes when the store opened inside the range", async () => {
    reportFor = (_from, to) => makeReport({ from_date: to, to_date: to, first_business_date: to });
    await renderWith(<ReportsScreen />);
    await fireEvent.press(await screen.findByTestId("report-range-month"));
    const month = datesForReportRange("month", new Date(), ZONE);
    if (month.from === month.to) return; // el día 1 del mes no hay nada que recortar
    expect(await screen.findByTestId("report-first-day")).toHaveTextContent(/^Tu tienda abrió el \d{2}\/\d{2}\/\d{4}; el reporte empieza ese día\.$/);
  });

  it("offline it does not ask the server", async () => {
    useIsOnline.mockReturnValue(false);
    await renderWith(<ReportsScreen />);
    expect(screen.getByText("Sin conexión")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("shows the other sections in the app instead of the web (owner)", async () => {
    await renderWith(<ReportsScreen />);
    await screen.findByTestId("report-total");
    expect(screen.queryByTestId("report-open-web")).toBeNull();
    for (const key of ["cierres", "caja", "stock", "descargas"]) expect(screen.getByTestId(`report-section-${key}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-section-cierres"));
    expect(mockRouter.push).toHaveBeenCalledWith("/reportes/cierres");
    expect(openBrowserAsync).not.toHaveBeenCalled();
  });

  it("a cashier only gets Movimientos de stock", async () => {
    signIn("cashier", 1);
    await renderWith(<ReportsScreen />);
    expect(screen.getByTestId("report-section-stock")).toBeTruthy();
    expect(screen.queryByTestId("report-section-cierres")).toBeNull();
    expect(screen.queryByTestId("report-section-descargas")).toBeNull();
  });
});
