import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import { useSession } from "@/session/sessionStore";
import { CajaScreen } from "./CajaScreen";

const mockRouter = { back: jest.fn(), push: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));
const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };

// Una API de mentira con el estado de la caja: abrir y cerrar lo cambian como el servidor.
let day: Record<string, unknown>;
let locked = true;
const posts: { path: string; body: unknown }[] = [];

function closedDay(overrides: Record<string, unknown> = {}) {
  return { id: null, status: "closed", business_date: "2026-12-25", opened_at: null, closed_at: null, first_business_date: "2026-11-01", ...overrides };
}

const preview = {
  business_day_id: "d1",
  business_date: "2026-12-25",
  opening_cash_amount: "100.00",
  sales_total: "61.00",
  sales_count: 2,
  voided_sales_count: 0,
  cash_sales_total: "61.00",
  qr_sales_total: "0.00",
  transfer_sales_total: "0.00",
  card_sales_total: "0.00",
  cash_movements_in_total: "0.00",
  cash_movements_out_total: "10.00",
  cash_movements_count: 1,
  expected_cash_amount: "151.00",
};

function fakeApi(path: string, options: { method?: string; body?: unknown } = {}) {
  if (options.method === "POST") {
    posts.push({ path, body: options.body });
    if (path === "/store-day/open") day = { ...day, id: "d1", status: "open", opened_at: "2026-12-25T12:00:00Z" };
    if (path === "/store-day/close") day = { ...day, status: "closed", closed_at: "2026-12-25T23:00:00Z" };
    return Promise.resolve(day);
  }
  switch (path) {
    case "/store-day/current":
      return Promise.resolve(day);
    case "/store-day/current/closing-preview":
      return Promise.resolve(preview);
    case "/cash-movements":
      return Promise.resolve({
        items: [{ id: "m1", movement_type: "expense", direction: "out", amount: "10.00", note: "Pan", occurred_at: "2026-12-25T14:00:00Z", voided_at: null, void_reason: null }],
        total: 1,
      });
    case "/store-day/reports":
      return Promise.resolve({ items: [{ ...preview, closed_at: "2026-12-24T23:00:00Z", business_date: "2026-12-24", counted_cash_amount: "150.00", cash_difference_amount: "-1.00" }], total: 1 });
    case "/store-day/current/events":
      return Promise.resolve(day.id ? [{ id: "e1", event_type: "open", note: null, created_by_user_id: "u1", created_at: "2026-12-25T12:00:00Z" }] : []);
    case "/users?limit=100&offset=0":
      return Promise.resolve({ items: [{ id: "u1", full_name: "Ana Pérez", email: "ana@tienda.test" }], total: 1 });
    case "/store/locale":
      return Promise.resolve({ country: "BO", currency: "BOB", currency_locked: locked, countries: [{ code: "BO", name: "Bolivia" }] });
    default:
      return Promise.reject(new Error(`sin respuesta para ${path}`));
  }
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CajaScreen />
    </QueryClientProvider>,
  );
}

function signIn(role: string) {
  useSession.setState({ user: { id: "u1", email: "ana@tienda.test", role, store_id: "store-a", store_name: "Tienda Ana", currency: "BOB", locale: "es-BO", country: "BO" } });
}

describe("Caja", () => {
  beforeEach(() => {
    posts.length = 0;
    locked = true;
    day = closedDay();
    api.request.mockReset();
    api.request.mockImplementation(fakeApi);
    jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.style === "destructive")?.onPress?.();
    });
  });

  it("el cajero solo ve si está abierta (sin montos ni acciones)", async () => {
    signIn("cashier");
    day = closedDay({ id: "d1", status: "open", opened_at: "2026-12-25T12:00:00Z" });
    await renderScreen();
    await waitFor(() => expect(screen.getByTestId("cash-status")).toHaveTextContent(/Abierta/));
    expect(screen.getByTestId("cash-cashier")).toHaveTextContent(/La caja está abierta desde las 08:00\. Ya se puede vender\./);
    expect(screen.getByTestId("cash-go-sell")).toBeTruthy();
    expect(screen.queryByTestId("cash-close")).toBeNull();
    expect(api.request).not.toHaveBeenCalledWith("/store-day/current/closing-preview", expect.anything());
  });

  it("como la web: quién la abrió, el historial de la jornada y, cerrada, el último cierre", async () => {
    signIn("owner");
    day = closedDay({ id: "d1", status: "open", opened_at: "2026-12-25T12:00:00Z", opened_by_user_id: "u1", opening_cash_amount: "100.00" });
    await renderScreen();
    await waitFor(() => expect(screen.getByTestId("cash-since")).toHaveTextContent("Desde 08:00 por Ana Pérez · La Paz"));
    expect(await screen.findByTestId("cash-history")).toHaveTextContent(/Apertura · 08:00 · Ana Pérez\s*Caja inicial Bs\s?100,00/);
    expect(screen.getByTestId("cash-out")).toHaveTextContent("Salida o gasto");
  });

  it("cerrada: dice qué hacer y muestra el último cierre", async () => {
    signIn("owner");
    await renderScreen();
    expect(await screen.findByTestId("cash-closed")).toHaveTextContent(/Para vender, abre la caja/);
    expect(await screen.findByTestId("cash-last-close")).toHaveTextContent(/Vendido.*Efectivo contado\s*Bs\s?150,00\s*Diferencia/);
  });

  it("el dueño abre la caja con un monto rápido y pasa a verla abierta", async () => {
    signIn("owner");
    await renderScreen();
    await waitFor(() => expect(screen.getByTestId("cash-open")).toBeTruthy());
    await fireEvent.press(screen.getByText(/^Bs\s?100,00$/));
    expect(screen.getByTestId("cash-open")).toHaveTextContent(/Abrir caja con Bs\s?100,00/);
    await fireEvent.press(screen.getByTestId("cash-open"));
    await waitFor(() => expect(screen.getByTestId("cash-status")).toHaveTextContent(/Abierta/));
    expect(posts).toEqual([{ path: "/store-day/open", body: { opening_cash_amount: "100", opening_note: null } }]);
    expect(screen.getByText("Caja abierta: ya puedes vender")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("cash-expected")).toHaveTextContent(/151,00/));
  });

  it("avisa que la primera caja fija la moneda", async () => {
    signIn("owner");
    locked = false;
    day = closedDay({ first_business_date: null });
    await renderScreen();
    await waitFor(() => expect(screen.getByText("Es la primera caja")).toBeTruthy());
    expect(screen.getByText(/la moneda queda fija en Bs \(BOB\) para Bolivia/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Cambiar país"));
    expect(mockRouter.push).toHaveBeenCalledWith("/ajustes/pais");
  });

  it("valida el monto antes de enviar", async () => {
    signIn("owner");
    await renderScreen();
    await waitFor(() => expect(screen.getByTestId("cash-opening-amount")).toBeTruthy());
    await fireEvent.changeText(screen.getByTestId("cash-opening-amount"), "12,345");
    await fireEvent.press(screen.getByTestId("cash-open"));
    expect(screen.getByText(/hasta 2 decimales/)).toBeTruthy();
    expect(posts).toHaveLength(0);
  });

  it("cierra contando: muestra lo que falta y manda lo contado", async () => {
    signIn("owner");
    day = closedDay({ id: "d1", status: "open", opened_at: "2026-12-25T12:00:00Z" });
    await renderScreen();
    await waitFor(() => expect(screen.getByTestId("cash-expected")).toHaveTextContent(/151,00/));
    expect(screen.getByText("Pan", { exact: false })).toBeTruthy();
    await fireEvent.press(screen.getByTestId("cash-close"));
    await fireEvent.changeText(screen.getByTestId("cash-counted"), "150");
    expect(screen.getByTestId("cash-difference")).toHaveTextContent(/Falta Bs\s?1,00/);
    await fireEvent.press(screen.getByTestId("cash-close-confirm"));
    // El símbolo de la moneda no se pasa a minúsculas en la confirmación.
    expect(jest.mocked(Alert.alert).mock.calls[0][1]).toMatch(/\(falta Bs\s?1,00\)/);
    await waitFor(() => expect(screen.getByTestId("cash-status")).toHaveTextContent(/Cerrada/));
    expect(posts).toEqual([{ path: "/store-day/close", body: { counted_cash_amount: "150", closing_note: null } }]);
    // La de hoy ya se cerró: se ofrece reabrir, no abrir otra.
    expect(screen.getByTestId("cash-reopen")).toBeTruthy();
  });

  it("registra un gasto y anula un movimiento con su razón", async () => {
    signIn("owner");
    day = closedDay({ id: "d1", status: "open", opened_at: "2026-12-25T12:00:00Z" });
    await renderScreen();
    await waitFor(() => expect(screen.getByTestId("cash-out")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("cash-out"));
    await fireEvent.press(screen.getByText("Retiro"));
    await fireEvent.changeText(screen.getByTestId("cash-movement-amount"), "20,50");
    await fireEvent.press(screen.getByTestId("cash-movement-save"));
    await waitFor(() => expect(screen.getByText("Movimiento registrado")).toBeTruthy());
    expect(posts[0]).toEqual({ path: "/cash-movements", body: { movement_type: "withdrawal", amount: "20.50", note: null } });

    await fireEvent.press(screen.getByText("Anular"));
    await fireEvent.press(screen.getByTestId("cash-void-confirm"));
    expect(screen.getByText("Escribe por qué anulas el movimiento")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("cash-void-reason"), "Me equivoqué de monto");
    await fireEvent.press(screen.getByTestId("cash-void-confirm"));
    await waitFor(() => expect(posts[1]).toEqual({ path: "/cash-movements/m1/void", body: { void_reason: "Me equivoqué de monto" } }));
  });

  it("si la API rechaza, muestra el motivo y no cambia nada", async () => {
    signIn("owner");
    api.request.mockImplementation((path: string, options: { method?: string } = {}) =>
      options.method === "POST" ? Promise.reject(new Error("La caja ya está abierta")) : fakeApi(path, options),
    );
    await renderScreen();
    await waitFor(() => expect(screen.getByTestId("cash-open")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("cash-open"));
    await waitFor(() => expect(screen.getByText("La caja ya está abierta")).toBeTruthy());
    expect(screen.getByTestId("cash-status")).toHaveTextContent(/Cerrada/);
  });
});
