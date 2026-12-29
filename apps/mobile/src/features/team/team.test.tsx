import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { DEFAULT_STOREFRONT_SETTINGS } from "@inventory/core/settings";
import type { BranchList } from "@inventory/core/team/branches";
import type { ReactElement } from "react";
import { Alert } from "react-native";
import { branchBody, invitationBody } from "@/data/queries/team";
import { useSession } from "@/session/sessionStore";
import { BranchFormScreen } from "./BranchFormScreen";
import { BranchesScreen } from "./BranchesScreen";
import { InviteScreen } from "./InviteScreen";
import { MemberBranchesScreen } from "./MemberBranchesScreen";
import { TeamScreen } from "./TeamScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({}) }));
jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => true }));
jest.mock("@/session/secureStorage", () => ({ saveSession: jest.fn(), loadSession: jest.fn(), clearSession: jest.fn(), peekDeviceId: () => null, getDeviceId: async () => "d1" }));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };

const BRANCHES: BranchList = {
  items: [
    { id: "b1", name: "Principal", is_primary: true, is_active: true, address: null, phone: null, created_at: "2026-01-01", today: { day_open: true, sales_total: "120.00", sales_count: 3, people: 2 } },
    { id: "b2", name: "Centro", is_primary: false, is_active: true, address: "Av. 6 de Agosto", phone: null, created_at: "2026-01-02", today: null },
  ],
  multi_branch: { active: true, limit: 3 },
  can_manage: true,
  manager_role: true,
};

const USERS = {
  items: [
    { id: "u1", email: "ana@tienda.test", store_id: "s1", full_name: "Ana Pérez", role: "owner", is_active: true, last_login_at: null, branch_ids: null },
    { id: "u2", email: "luis@tienda.test", store_id: "s1", full_name: "Luis", role: "cashier", is_active: true, last_login_at: null, branch_ids: ["b2"] },
  ],
  total: 2,
  limit: 100,
  offset: 0,
};

const INVITES = {
  items: [
    {
      id: "i1",
      store_id: "s1",
      email: "nueva@tienda.test",
      role: "cashier",
      status: "pending",
      expires_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      invited_by_user_id: "u1",
      accepted_by_user_id: null,
      created_at: null,
      accepted_at: null,
      revoked_at: null,
      last_sent_at: null,
      send_count: 1,
    },
  ],
  total: 1,
  limit: 100,
  offset: 0,
};

const STORE = { id: "s1", name: "Kiosco Ana", storefront_settings: DEFAULT_STOREFRONT_SETTINGS, cashier_permissions: [] as string[] };

function serve(overrides: Record<string, unknown> = {}) {
  api.request.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
    const method = init?.method ?? "GET";
    const key = `${method} ${path.split("?")[0]}`;
    if (key in overrides) return overrides[key];
    if (key === "GET /branches") return BRANCHES;
    if (key === "GET /users") return USERS;
    if (key === "GET /user-invitations") return INVITES;
    if (key === "GET /store") return STORE;
    if (key === "PATCH /store") return { ...STORE, ...(init?.body as object) };
    return {};
  });
}

function signIn(role = "owner") {
  useSession.setState({
    refreshToken: "r",
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "s1", branch_id: "b1", store_name: "Kiosco Ana", currency: "BOB", locale: "es-BO", country: "BO" } as never,
  });
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const calls = (method: string, path: string) => api.request.mock.calls.filter(([p, init]) => p === path && (init?.method ?? "GET") === method);

beforeEach(() => {
  jest.clearAllMocks();
  signIn();
  serve();
});

describe("cuerpos de los pedidos", () => {
  it("la invitación lleva sucursales solo para Encargado o Cajero", () => {
    expect(invitationBody({ email: " ana@x.com ", role: "cashier", branch_ids: ["b2"] })).toEqual({ email: "ana@x.com", role: "cashier", branch_ids: ["b2"] });
    expect(invitationBody({ email: "ana@x.com", role: "owner", branch_ids: ["b2"] })).toEqual({ email: "ana@x.com", role: "owner" });
    expect(invitationBody({ email: "ana@x.com", role: "manager", branch_ids: [] })).toEqual({ email: "ana@x.com", role: "manager" });
  });

  it("la sucursal va recortada, como en la web", () => {
    expect(branchBody({ name: " Centro ", address: "  ", phone: " 7000 " })).toEqual({ name: "Centro", address: "", phone: "7000" });
  });
});

describe("Equipo", () => {
  it("muestra a las personas con su rol, sucursal e invitaciones abiertas", async () => {
    await renderWith(<TeamScreen />);
    expect(await screen.findByText("Ana Pérez (tú)")).toBeTruthy();
    expect(screen.getByText("Dueño")).toBeTruthy();
    // Como la web en el celular: la sucursal arriba, el correo y el último ingreso debajo.
    expect(screen.getByTestId("team-user-u2")).toHaveTextContent(/Centro\s*luis@tienda\.test · Último ingreso: nunca entró/i);
    expect(await screen.findByText("nueva@tienda.test")).toBeTruthy();
    expect(screen.getByText(/Invitación pendiente · vence en 3 días/)).toBeTruthy();
  });

  it("el permiso del cajero guarda la lista entera en la tienda", async () => {
    await renderWith(<TeamScreen />);
    const toggle = await screen.findByTestId("team-grant-sales.void_own");
    await fireEvent.press(toggle);
    await waitFor(() => expect(calls("PATCH", "/store")).toHaveLength(1));
    expect(calls("PATCH", "/store")[0][1].body).toEqual({ cashier_permissions: ["sales.void_own"] });
    // Con dos sucursales también se ofrece recibir transferencias.
    expect(screen.getByTestId("team-grant-transfers.receive")).toBeTruthy();
  });

  it("como la web, cambiar el rol se confirma antes con su explicación", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await renderWith(<TeamScreen />);
    await fireEvent.press(await screen.findByTestId("team-user-u2"));
    // En una hoja: un Alert de Android cortaría a 3 botones.
    for (const key of ["role-manager", "role-owner", "branches", "status"]) expect(screen.getByTestId(`team-menu-${key}`)).toBeTruthy();
    expect(screen.getByTestId("team-menu-status")).toHaveTextContent("Desactivar");
    await fireEvent.press(screen.getByTestId("team-menu-role-owner"));
    expect(alert.mock.calls[0][0]).toBe("¿Hacer dueño a Luis?");
    expect(alert.mock.calls[0][1]).toMatch(/incluida la caja, la configuración y las personas/);
    expect(api.request.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
    alert.mock.calls[0][2]!.find((o) => o.text === "Hacer dueño")!.onPress!();
    await waitFor(() => expect(api.request.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1));
    expect(await screen.findByText("Luis ahora es dueño")).toBeTruthy();
    alert.mockRestore();
  });

  it("explica qué puede hacer cada rol, con el permiso de anular según la tienda", async () => {
    await renderWith(<TeamScreen />);
    expect(await screen.findByTestId("team-roles")).toHaveTextContent(/No anula ventas, salvo que se lo permitas arriba/);
    expect(screen.getByText(/lleva sus sucursales/)).toBeTruthy();
  });

  it("el cajero no entra", async () => {
    signIn("cashier");
    await renderWith(<TeamScreen />);
    expect(screen.queryByTestId("team-invite")).toBeNull();
  });
});

describe("Invitar", () => {
  it("no envía un correo inválido", async () => {
    await renderWith(<InviteScreen />);
    await fireEvent.changeText(screen.getByTestId("invite-email"), "ana@");
    await fireEvent.press(screen.getByTestId("invite-send"));
    expect(await screen.findByText("Ese correo no es válido. Ej.: ana@correo.com")).toBeTruthy();
    expect(calls("POST", "/user-invitations")).toHaveLength(0);
  });

  it("invita a un Encargado a una sucursal y vuelve a Equipo", async () => {
    await renderWith(<InviteScreen />);
    await fireEvent.changeText(screen.getByTestId("invite-email"), "rosa@tienda.test");
    await fireEvent.press(await screen.findByTestId("invite-role-manager"));
    await fireEvent.press(await screen.findByTestId("invite-branch-b2"));
    await fireEvent.press(screen.getByTestId("invite-send"));
    await waitFor(() => expect(calls("POST", "/user-invitations")).toHaveLength(1));
    expect(calls("POST", "/user-invitations")[0][1].body).toEqual({ email: "rosa@tienda.test", role: "manager", branch_ids: ["b2"] });
    await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: "/ajustes/equipo", params: { enviado: "rosa@tienda.test" } }));
  });

  it("muestra el error de la API en palabras de la tienda", async () => {
    api.request.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === "POST") throw new Error("User already exists");
      return path.startsWith("/branches") ? BRANCHES : {};
    });
    await renderWith(<InviteScreen />);
    await fireEvent.changeText(screen.getByTestId("invite-email"), "luis@tienda.test");
    await fireEvent.press(screen.getByTestId("invite-send"));
    expect(await screen.findByText("Esa persona ya está en la tienda o tiene una invitación.")).toBeTruthy();
  });
});

describe("Sucursales", () => {
  it("muestra cómo va cada una y el uso del plan", async () => {
    await renderWith(<BranchesScreen />);
    expect(await screen.findByText("2 de 3 sucursales")).toBeTruthy();
    expect(screen.getByText(/Caja abierta · .*120.* hoy · 2 personas/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("branches-add"));
    expect(mockRouter.push).toHaveBeenCalledWith("/ajustes/sucursales/nueva");
  });

  it("en el límite no deja agregar y lo explica como la web", async () => {
    serve({ "GET /branches": { ...BRANCHES, multi_branch: { active: true, limit: 2 } } });
    await renderWith(<BranchesScreen />);
    expect(await screen.findByTestId("branches-limit")).toHaveTextContent(/Tu plan permite hasta 2 sucursales activas/);
    expect(screen.queryByTestId("branches-add")).toBeNull();
  });

  it("como la web: dónde estás, la dirección, y desactivar se confirma", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await renderWith(<BranchesScreen />);
    expect(await screen.findByTestId("branch-b1")).toHaveTextContent(/Estás aquí/);
    expect(screen.getByTestId("branch-b2")).toHaveTextContent(/Av\. 6 de Agosto/);
    await fireEvent.press(screen.getByTestId("branch-b2"));
    alert.mock.calls[0][2]!.find((o) => o.text === "Desactivar")!.onPress!();
    expect(alert.mock.calls[1][0]).toBe("¿Desactivar Centro?");
    expect(api.request.mock.calls.filter(([, init]) => init?.method && init.method !== "GET")).toHaveLength(0);
    alert.mock.calls[1][2]!.find((o) => o.text === "Desactivar")!.onPress!();
    expect(await screen.findByText("Centro quedó desactivada")).toBeTruthy();
    alert.mockRestore();
  });

  it("agregar pide el nombre y crea la sucursal", async () => {
    await renderWith(<BranchFormScreen />);
    await fireEvent.press(screen.getByTestId("branch-save"));
    expect(await screen.findByText("Escribe el nombre de la sucursal")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("branch-name"), "Norte");
    await fireEvent.press(screen.getByTestId("branch-save"));
    await waitFor(() => expect(calls("POST", "/branches")).toHaveLength(1));
    expect(calls("POST", "/branches")[0][1].body).toEqual({ name: "Norte", address: "", phone: "" });
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
  });

  it("editar parte de los datos de la sucursal", async () => {
    await renderWith(<BranchFormScreen branchId="b2" />);
    expect((await screen.findByTestId("branch-address")).props.value).toBe("Av. 6 de Agosto");
    await fireEvent.changeText(screen.getByTestId("branch-name"), "Centro 2");
    await fireEvent.press(screen.getByTestId("branch-save"));
    await waitFor(() => expect(calls("PATCH", "/branches/b2")).toHaveLength(1));
    expect(calls("PATCH", "/branches/b2")[0][1].body).toEqual({ name: "Centro 2", address: "Av. 6 de Agosto", phone: "" });
  });

  it("las sucursales de una persona: al menos una, y se guardan", async () => {
    await renderWith(<MemberBranchesScreen userId="u2" />);
    expect(await screen.findByText("¿Dónde trabaja Luis?")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("member-branch-b2"));
    expect(screen.getByTestId("member-branches-save").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByTestId("member-branch-b1"));
    await fireEvent.press(screen.getByTestId("member-branches-save"));
    await waitFor(() => expect(calls("PUT", "/users/u2/branches")).toHaveLength(1));
    expect(calls("PUT", "/users/u2/branches")[0][1].body).toEqual({ branch_ids: ["b1"] });
  });
});
