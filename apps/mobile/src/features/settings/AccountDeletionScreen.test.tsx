import type { MyDeletion } from "@inventory/core/account";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import { useSession } from "@/session/sessionStore";
import { accessLevel, deletionRequested } from "@/session/types";
import { AccountDeletionScreen } from "./AccountDeletionScreen";

const mockRouter = { push: jest.fn(), back: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("@/data/api", () => {
  const { ApiError } = jest.requireActual("@/data/api/errors");
  return { api: { request: jest.fn() }, ApiError };
});
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: jest.fn(() => true) }));
jest.mock("@/session/auth", () => ({ switchContext: jest.fn(async () => undefined) }));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const { useIsOnline } = jest.requireMock("@/features/sync/useConnection") as { useIsOnline: jest.Mock };
const { switchContext } = jest.requireMock("@/session/auth") as { switchContext: jest.Mock };

const STORES = [
  { store_id: "s1", name: "Bodega Mía", role: "owner", deleted: true },
  { store_id: "s2", name: "Bodega Centro", role: "cashier", deleted: false },
];
const NONE: MyDeletion = { request: null, last: null, stores: STORES };
const PENDING: MyDeletion = {
  ...NONE,
  request: {
    id: "r1",
    requested_at: "2026-12-28T15:00:00Z",
    scheduled_for: "2027-01-27T15:00:00Z",
    source: "app",
    reason: null,
    status: "pending",
    cancelled_at: null,
    decided_at: null,
    decision_note: null,
  },
};

async function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return render(
    <QueryClientProvider client={client}>
      <AccountDeletionScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  useIsOnline.mockReturnValue(true);
  useSession.setState({ user: { id: "u1", email: "ana@tienda.test", role: "owner", store_id: "s1", branch_id: "b1" }, offline: false });
});

describe("Borrar mi cuenta", () => {
  it("shows what happens to each store and asks only after the checkbox and the confirmation", async () => {
    api.request.mockImplementation(async (_path: string, options?: { method?: string }) => (options?.method === "POST" ? PENDING : NONE));
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    await renderScreen();

    expect(await screen.findByText("Bodega Mía")).toBeTruthy();
    expect(screen.getByText("Se borra con sus productos, ventas y caja")).toBeTruthy();
    expect(screen.getByText("Sales tú; las ventas quedan en la tienda")).toBeTruthy();
    expect(screen.getByTestId("deletion-ask").props.accessibilityState).toMatchObject({ disabled: true });
    // Descargar los datos antes de irse: en la app, no en la web.
    await fireEvent.press(screen.getByTestId("deletion-download"));
    expect(mockRouter.push).toHaveBeenCalledWith("/reportes/descargas");

    await fireEvent.changeText(screen.getByLabelText("¿Por qué te vas? (opcional)"), "  Cierro  ");
    await fireEvent.press(screen.getByTestId("deletion-understood"));
    await fireEvent.press(screen.getByTestId("deletion-ask"));

    expect(alert).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("deletion-cancel")).toBeTruthy());
    expect(api.request).toHaveBeenCalledWith("/me/account-deletion", { method: "POST", body: { source: "app", reason: "Cierro" } });
    expect(switchContext).toHaveBeenCalledWith("s1", "b1"); // la sesión trae el solo lectura
  });

  it("while pending it can be cancelled", async () => {
    api.request.mockImplementation(async (_path: string, options?: { method?: string }) => (options?.method === "DELETE" ? NONE : PENDING));
    jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await renderScreen();

    await fireEvent.press(await screen.findByTestId("deletion-cancel"));

    await waitFor(() => expect(screen.getByTestId("deletion-ask")).toBeTruthy());
    expect(api.request).toHaveBeenCalledWith("/me/account-deletion", { method: "DELETE" });
  });

  it("needs internet", async () => {
    useIsOnline.mockReturnValue(false);
    await renderScreen();
    expect(screen.getByText("Necesitas internet")).toBeTruthy();
    expect(api.request).not.toHaveBeenCalled();
  });
});

describe("nivel de acceso de la sesión", () => {
  it("uses the computed level, so a deletion request makes the store read-only", () => {
    const user = { id: "u1", email: "a@b.c", access_status: "active", access_level: "read_only", access_reason: "deletion_requested" };
    expect(accessLevel(user)).toBe("read_only");
    expect(deletionRequested(user)).toBe(true);
    expect(deletionRequested({ ...user, access_reason: "payment_overdue" })).toBe(false);
    // Sesión guardada de antes, sin access_level.
    expect(accessLevel({ id: "u1", email: "a@b.c", access_status: "read_only" })).toBe("read_only");
  });
});
