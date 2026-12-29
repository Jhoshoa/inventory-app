import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { DEFAULT_STOREFRONT_SETTINGS, type StoreLocaleSettings, type StoreResponse } from "@inventory/core/settings";
import type { ReactElement } from "react";
import { ApiError } from "@/data/api/errors";
import { sessionPatchFromLocale } from "@/data/queries/store";
import { useSession } from "@/session/sessionStore";
import { DiscountPolicyForm } from "./DiscountPolicyScreen";
import { SettingsHomeScreen } from "./SettingsHomeScreen";
import { StoreDataForm } from "./StoreDataScreen";
import { StoreLocaleForm } from "./StoreLocaleScreen";
import { StorefrontForm, initialHours, storefrontPatch } from "./StorefrontScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({}) }));
jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => true }));
jest.mock("@/session/secureStorage", () => ({ saveSession: jest.fn(), loadSession: jest.fn(), clearSession: jest.fn(), peekDeviceId: () => null, getDeviceId: async () => "d1" }));
jest.mock("@/data/db/database", () => ({ openCatalog: async () => ({ getById: async () => null, search: async () => [] }) }));
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("expo-image-picker", () => ({}));
jest.mock("expo-image-manipulator", () => ({ ImageManipulator: {}, SaveFormat: { JPEG: "jpeg" } }));
jest.mock("expo-file-system", () => ({ File: jest.fn() }));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };

const STORE: StoreResponse = {
  id: "s1",
  name: "Kiosco Ana",
  address: "Calle 1",
  phone: null,
  is_active: true,
  allow_percentage_discount: true,
  max_percentage_discount: "10.00",
  allow_manual_discount: false,
  max_manual_discount_amount: "0.00",
  allow_cashier_discount_override: false,
  default_alert_days: 7,
  storefront_enabled: false,
  storefront_slug: null,
  storefront_tier: "free",
  storefront_logo_url: null,
  storefront_banner_url: null,
  storefront_color_primary: null,
  storefront_color_secondary: null,
  storefront_description: null,
  storefront_whatsapp: null,
  storefront_payment_qr_url: null,
  storefront_payment_instructions: null,
  storefront_settings: DEFAULT_STOREFRONT_SETTINGS,
};

const LOCALE: StoreLocaleSettings = {
  country: "BO",
  currency: "BOB",
  locale: "es-BO",
  timezone: "America/La_Paz",
  currency_locked: false,
  timezone_locked: false,
  countries: [
    { code: "BO", name: "Bolivia", currency: "BOB", currencies: ["BOB", "USD"], locale: "es-BO", timezones: ["America/La_Paz"], phone_prefix: "+591", tax_id_label: "NIT" },
    { code: "PE", name: "Perú", currency: "PEN", currencies: ["PEN", "USD"], locale: "es-PE", timezones: ["America/Lima"], phone_prefix: "+51", tax_id_label: "RUC" },
  ],
  currencies: [
    { code: "BOB", name: "Boliviano", decimals: 2 },
    { code: "PEN", name: "Sol", decimals: 2 },
    { code: "USD", name: "Dólar", decimals: 2 },
  ],
};

function signIn(role = "owner", extra: Record<string, unknown> = {}) {
  useSession.setState({
    refreshToken: "r",
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "s1", store_name: "Kiosco Ana", currency: "BOB", locale: "es-BO", country: "BO", ...extra } as never,
  });
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  signIn();
});

describe("Configuración (como la web)", () => {
  function answer(store: StoreResponse = STORE, branches = { items: [{ id: "b1" }], multi_branch: { active: false } }) {
    api.request.mockImplementation(async (path: string) => {
      if (path === "/store") return store;
      if (path.startsWith("/users?")) return { items: [{ id: "u1", is_active: true }, { id: "u2", is_active: true }, { id: "u3", is_active: false }], total: 3 };
      if (path.startsWith("/user-invitations")) return { items: [{ id: "i1", status: "pending" }, { id: "i2", status: "accepted" }], total: 2 };
      if (path === "/branches") return branches;
      throw new Error(`sin respuesta para ${path}`);
    });
  }

  it("muestra la tienda con su plan, los tres grupos y los resúmenes", async () => {
    signIn("owner", { subscription_status: "trial", days_until_trial_ends: 9 });
    answer();
    await renderWith(<SettingsHomeScreen />);
    expect(screen.getByText("Plan Prueba · quedan 9 días")).toBeTruthy();
    expect(screen.getByText("TU NEGOCIO")).toBeTruthy();
    expect(screen.getByText("VENTAS EN LÍNEA")).toBeTruthy();
    expect(screen.getByText("EQUIPO Y CUENTA")).toBeTruthy();
    expect(await screen.findByText("Hasta 10%")).toBeTruthy();
    expect(await screen.findByText("2 personas · 1 invitación pendiente")).toBeTruthy();
    expect(await screen.findByText("Apagado")).toBeTruthy();
    // Una sola sucursal y sin Multi-sucursal: no aparece, como en la web.
    expect(screen.queryByTestId("settings-sucursales")).toBeNull();
    // Categorías, Lugares y Etiquetas están en el ⋯ de Productos, como en la web.
    expect(screen.queryByText("Categorías")).toBeNull();
    for (const label of ["Datos de la tienda", "País y moneda", "Precios y descuentos", "Catálogo público", "Usuarios y permisos", "Plan y pagos", "Mi perfil"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it("cada fila abre su pantalla y 'Ver planes' abre el plan", async () => {
    answer();
    await renderWith(<SettingsHomeScreen />);
    const routes: [string, string][] = [
      ["settings-tienda", "/ajustes/tienda"],
      ["settings-pais", "/ajustes/pais"],
      ["settings-precios", "/ajustes/precios"],
      ["settings-catalogo", "/ajustes/vitrina"],
      ["settings-usuarios", "/ajustes/equipo"],
      ["settings-plan", "/ajustes/plan"],
      ["settings-perfil", "/ajustes/perfil"],
      ["settings-see-plans", "/ajustes/plan"],
    ];
    for (const [id, href] of routes) {
      await fireEvent.press(screen.getByTestId(id));
      expect(mockRouter.push).toHaveBeenLastCalledWith(href);
    }
  });

  it("Sucursales aparece con varias sucursales, con su resumen", async () => {
    answer({ ...STORE, storefront_enabled: true }, { items: [{ id: "b1" }, { id: "b2" }], multi_branch: { active: true } } as never);
    await renderWith(<SettingsHomeScreen />);
    expect(await screen.findByTestId("settings-sucursales")).toBeTruthy();
    expect(screen.getByText("Activo")).toBeTruthy();
  });

  it("el buscador filtra por palabras sin acentos y avisa si no hay nada", async () => {
    answer();
    await renderWith(<SettingsHomeScreen />);
    await fireEvent.changeText(screen.getByTestId("settings-search"), "whatsapp");
    expect(screen.getByTestId("settings-catalogo")).toBeTruthy();
    expect(screen.queryByTestId("settings-tienda")).toBeNull();
    expect(screen.queryByText("TU NEGOCIO")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("settings-search"), "contrasena");
    expect(screen.getByTestId("settings-perfil")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("settings-search"), "zzz");
    expect(screen.getByText("Nada coincide con “zzz”.")).toBeTruthy();
  });

  it("el cajero no entra", async () => {
    signIn("cashier");
    await renderWith(<SettingsHomeScreen />);
    expect(screen.getByText("Solo el dueño")).toBeTruthy();
    expect(screen.queryByTestId("settings-tienda")).toBeNull();
  });
});

describe("Datos de la tienda", () => {
  it("valida, manda dirección y teléfono aunque estén vacíos y pone el nombre nuevo en la sesión", async () => {
    api.request.mockResolvedValue({ ...STORE, name: "Kiosco Ana 2", address: "" });
    await renderWith(<StoreDataForm store={STORE} />);
    await fireEvent.changeText(screen.getByTestId("store-name"), "  ");
    await fireEvent.press(screen.getByTestId("store-save"));
    expect(screen.getByText("El nombre de la tienda es requerido")).toBeTruthy();
    expect(api.request).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByTestId("store-name"), "Kiosco Ana 2");
    await fireEvent.changeText(screen.getByTestId("store-address"), "");
    await fireEvent.press(screen.getByTestId("store-save"));
    await waitFor(() => expect(screen.getByText("Guardado")).toBeTruthy());
    expect(api.request).toHaveBeenCalledWith("/store", { method: "PATCH", body: { name: "Kiosco Ana 2", address: "", phone: "" } });
    expect(useSession.getState().user?.store_name).toBe("Kiosco Ana 2");
  });

  it("con el plan vencido no deja guardar", async () => {
    signIn("owner", { access_level: "read_only" });
    await renderWith(<StoreDataForm store={STORE} />);
    expect(screen.getByText("Solo lectura")).toBeTruthy();
  });
});

describe("Precios y descuentos", () => {
  it("manda los topes como la web (punto decimal, 0 si se apaga)", async () => {
    api.request.mockResolvedValue(STORE);
    await renderWith(<DiscountPolicyForm store={STORE} />);
    expect(screen.getByTestId("discount-percentage-max").props.value).toBe("10");
    await fireEvent.changeText(screen.getByTestId("discount-percentage-max"), "12,5");
    await fireEvent.press(screen.getByTestId("discount-amount"));
    await fireEvent.press(screen.getByTestId("discount-save"));
    expect(screen.getByText("Define un monto máximo mayor a 0 para habilitar esta opción.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("discount-amount-max"), "5");
    await fireEvent.press(screen.getByTestId("discount-cashier"));
    await fireEvent.press(screen.getByTestId("discount-save"));
    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith("/store", {
        method: "PATCH",
        body: { allow_percentage_discount: true, max_percentage_discount: "12.5", allow_manual_discount: true, max_manual_discount_amount: "5", allow_cashier_discount_override: true },
      }),
    );
  });
});

describe("País y moneda", () => {
  it("al elegir otro país sugiere su moneda y zona, y guarda en la sesión los formatos nuevos", async () => {
    const saved = { ...LOCALE, country: "PE", currency: "PEN", locale: "es-PE", timezone: "America/Lima" };
    api.request.mockResolvedValue(saved);
    await renderWith(<StoreLocaleForm settings={LOCALE} />);
    expect(screen.getByTestId("locale-save").props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId("locale-country-PE"));
    await fireEvent.press(screen.getByTestId("locale-save"));
    await waitFor(() => expect(api.request).toHaveBeenCalledWith("/store/locale", { method: "PATCH", body: { country: "PE", currency: "PEN", timezone: "America/Lima" } }));
    await waitFor(() => expect(useSession.getState().user).toMatchObject({ country: "PE", currency: "PEN", locale: "es-PE", phone_prefix: "+51", tax_id_label: "RUC" }));
  });

  it("con la moneda fija solo deja países con esa moneda y lo explica", async () => {
    await renderWith(<StoreLocaleForm settings={{ ...LOCALE, currency_locked: true, timezone_locked: true }} />);
    expect(screen.getByText(/La moneda quedó fija/)).toBeTruthy();
    expect(screen.getByText("Cierra la caja antes de cambiar la zona horaria.")).toBeTruthy();
    expect(screen.queryByTestId("locale-country-PE")).toBeNull();
  });

  it("los decimales de la moneda pasan a la sesión", () => {
    expect(sessionPatchFromLocale({ ...LOCALE, currencies: [{ code: "BOB", name: "Boliviano", decimals: 0 }] }).currency_decimals).toBe(0);
  });
});

describe("Vitrina", () => {
  it("arma el mismo PATCH que la web: sin link vacío, horario solo si se muestra", () => {
    const form = {
      enabled: false,
      slug: "",
      colorPrimary: "",
      colorSecondary: "",
      description: " Hola ",
      whatsapp: "",
      paymentInstructions: "",
      settings: { ...DEFAULT_STOREFRONT_SETTINGS, address: " ", instagram: "ana_kiosco" },
      hoursEnabled: false,
      hours: initialHours(null),
    };
    const { body } = storefrontPatch(form);
    expect(body).not.toHaveProperty("storefront_slug");
    expect(body.storefront_description).toBe("Hola");
    expect(body.storefront_settings).toMatchObject({ hours: null, address: null, instagram: "ana_kiosco" });
    const withHours = storefrontPatch({ ...form, slug: "Kiosco-Ana", hoursEnabled: true }).body;
    expect(withHours.storefront_slug).toBe("kiosco-ana");
    expect(withHours.storefront_settings.hours?.[6]).toEqual({ is_open: false, opens_at: null, closes_at: null });
    expect(withHours.storefront_settings.hours?.[0]).toEqual({ is_open: true, opens_at: "08:00", closes_at: "20:00" });
  });

  it("encendida sin link avisa en el campo, y una hora mal escrita también", async () => {
    await renderWith(<StorefrontForm store={STORE} />);
    await fireEvent.press(screen.getByTestId("storefront-enabled"));
    await fireEvent.press(screen.getByTestId("storefront-hours"));
    await fireEvent.changeText(screen.getByTestId("hours-0-opens"), "8");
    await fireEvent.press(screen.getByTestId("storefront-save"));
    expect(screen.getByText("Elige el link antes de encender el catálogo")).toBeTruthy();
    expect(screen.getByText("Lunes: escribe la hora como 08:30")).toBeTruthy();
    expect(api.request).not.toHaveBeenCalled();
  });

  it("un 422 del backend se muestra en su campo", async () => {
    api.request.mockRejectedValue(
      new ApiError("Datos inválidos", 422, "validation_error", [{ loc: ["body", "storefront_settings", "maps_url"], msg: "Value error, Link de Maps inválido" }]),
    );
    await renderWith(<StorefrontForm store={{ ...STORE, storefront_slug: "kiosco-ana" }} />);
    await fireEvent.press(screen.getByTestId("storefront-save"));
    await waitFor(() => expect(screen.getByText("Link de Maps inválido")).toBeTruthy());
  });

  it("encendida y con link: compartir y ver la vitrina", async () => {
    await renderWith(<StorefrontForm store={{ ...STORE, storefront_enabled: true, storefront_slug: "kiosco-ana" }} />);
    expect(screen.getByTestId("storefront-share")).toBeTruthy();
    expect(screen.getByText(/\/t\/kiosco-ana$/)).toBeTruthy();
  });
});
