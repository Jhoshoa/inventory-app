import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { useSession } from "@/session/sessionStore";
import { PlanScreen } from "./PlanScreen";
import { SettingsHomeScreen } from "./SettingsHomeScreen";

const mockRouter = { push: jest.fn(), back: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => true }));
jest.mock("@/session/secureStorage", () => ({ saveSession: jest.fn(), loadSession: jest.fn(), clearSession: jest.fn(), peekDeviceId: () => null, getDeviceId: async () => "d1" }));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };

const STATUS = {
  subscription_status: "past_due",
  access_status: "active",
  trial_expires_at: null,
  days_until_trial_ends: null,
  next_billing_date: "2026-12-20",
  days_until_next_billing: -8,
  grace_days_remaining: 4,
  is_trial: false,
  is_expired: false,
  should_warn: true,
  plan_name: "Tienda",
  monthly_amount: "70.00",
  price_lines: [
    { kind: "plan", concept: "Plan Tienda", quantity: 1, unit_price: "50.00", amount: "50.00" },
    { kind: "extra_branches", concept: "Sucursales extra", quantity: 2, unit_price: "10.00", amount: "20.00" },
  ],
  balance: "-70.00",
  pending_charges: [{ id: "c1", concept: "Diciembre", amount: "70.00", remaining: "70.00", created_at: "2026-12-20T12:00:00Z", lines: [] }],
};

function signIn(role = "owner") {
  useSession.setState({
    refreshToken: "r",
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "s1", store_name: "Kiosco Ana", currency: "BOB", locale: "es-BO", country: "BO", timezone: "America/La_Paz" } as never,
  });
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  signIn();
  api.request.mockImplementation(async (path: string) => {
    if (path === "/billing/status") return STATUS;
    if (path === "/billing/history") return { items: [{ id: "h1", kind: "payment_overdue", actor: "system", created_at: "2026-12-21T03:00:00Z", details: { grace_ends_at: "2027-01-01T03:59:00Z" } }] };
    throw new Error(`sin respuesta para ${path}`);
  });
});

describe("Configuración › Plan y pagos", () => {
  it("shows the status, what is paid a month, the account and the history, read-only", async () => {
    await renderWith(<PlanScreen />);
    expect(await screen.findAllByText("En gracia")).toHaveLength(2); // la tarjeta y "Suscripción"
    // Como la web: el titular grande y el detalle debajo.
    expect(screen.getByText("Quedan 4 días de gracia")).toBeTruthy();
    expect(screen.getByText(/^Venció la fecha del plan/)).toBeTruthy();
    expect(screen.getByText("Sucursales extra · 2 × Bs 10,00")).toBeTruthy();
    expect(screen.getByText("Total al mes")).toBeTruthy();
    expect(screen.getByText("Diciembre")).toBeTruthy();
    expect(screen.getByTestId("plan-balance")).toHaveTextContent("Debes Bs 70,00");
    expect(await screen.findByText("20/12 · Venció el pago · gracia hasta el 31/12")).toBeTruthy();
    // Regla de Google Play: nada para pagar o cambiar de plan desde la app.
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/WhatsApp|Pagar|pide tu plan|Mejorar/i)).toBeNull();
  });

  it("is listed in Configuración, and a cashier cannot open it", async () => {
    await renderWith(<SettingsHomeScreen />);
    expect(screen.getByTestId("settings-plan")).toBeTruthy();
    signIn("cashier");
    await renderWith(<PlanScreen />);
    expect(screen.getByText("Solo el dueño")).toBeTruthy();
    expect(api.request).not.toHaveBeenCalledWith("/billing/status", expect.anything());
  });
});
