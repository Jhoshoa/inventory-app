import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import type { CatalogProduct } from "@/data/db/catalogRepository";
import { ApiError } from "@/data/api/errors";
import { categoryBody, cleanLocation } from "@/data/queries/catalogAdmin";
import { useSession } from "@/session/sessionStore";
import { CategoriesScreen } from "./CategoriesScreen";
import { CategoryFormScreen } from "./CategoryFormScreen";
import { LabelsScreen, labelItems } from "./LabelsScreen";
import { base64ToBytes } from "./labelPrint";
import { LocationFormScreen } from "./LocationFormScreen";
import { LocationsScreen } from "./LocationsScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({}) }));
jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => true }));
jest.mock("@/session/secureStorage", () => ({ saveSession: jest.fn(), loadSession: jest.fn(), clearSession: jest.fn(), peekDeviceId: () => null, getDeviceId: async () => "d1" }));
jest.mock("expo-print", () => ({ printAsync: jest.fn(async () => undefined), printToFileAsync: jest.fn(async () => ({ uri: "file:///cache/Print/x.pdf", base64: "JVBERi0=" })) }));
jest.mock("expo-sharing", () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));
jest.mock("expo-file-system", () => ({
  Paths: { document: "doc", cache: "cache" },
  File: jest.fn().mockImplementation((dir: string, name: string) => ({ uri: `file:///${dir}/${name}`, exists: false, textSync: () => "", create: jest.fn(), delete: jest.fn(), write: jest.fn() })),
}));

const mockLeche: CatalogProduct = {
  id: "p1",
  name: "Leche Pil",
  price: "8.50",
  effectivePrice: "8.50",
  discountType: null,
  discountValue: "0",
  discountEndsAt: null,
  stock: 10,
  minStock: 2,
  unit: "unidad",
  sku: "LAC000001",
  qrCode: "7771234",
  category: "Lácteos",
  photoUrl: null,
  locations: [],
};
const mockSinCodigo: CatalogProduct = { ...mockLeche, id: "p2", name: "Pan suelto", qrCode: null, sku: null };

jest.mock("@/data/db/database", () => ({
  openCatalog: async () => ({
    search: async ({ query }: { query: string }) => [mockLeche, mockSinCodigo].filter((p) => p.name.toLowerCase().includes(query.toLowerCase())),
    getById: async (id: string) => [mockLeche, mockSinCodigo].find((p) => p.id === id) ?? null,
  }),
}));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const Print = jest.requireMock("expo-print") as { printAsync: jest.Mock; printToFileAsync: jest.Mock };
const Sharing = jest.requireMock("expo-sharing") as { shareAsync: jest.Mock };

const CATEGORIES = {
  items: [
    { id: "c1", name: "Lácteos", sku_prefix: "LAC", next_sku_number: 5, is_active: true },
    { id: "c2", name: "Viejos", sku_prefix: "VIE", next_sku_number: 1, is_active: false },
  ],
};
const LOCATIONS = {
  items: [
    { id: "l1", zone: "Pasillo 1", shelf: "A", level: null, label: "Pasillo 1 · A", product_count: 3 },
    { id: "l2", zone: "Depósito", shelf: null, level: null, label: "Depósito", product_count: 0 },
  ],
};

function serve(overrides: Record<string, unknown> = {}) {
  api.request.mockImplementation(async (path: string, init?: { method?: string }) => {
    const key = `${init?.method ?? "GET"} ${path.split("?")[0]}`;
    if (key in overrides) {
      const value = overrides[key];
      if (value instanceof Error) throw value;
      return value;
    }
    if (key === "GET /product-categories") return CATEGORIES;
    if (key === "GET /store-locations") return LOCATIONS;
    return {};
  });
}

function signIn(role = "owner") {
  useSession.setState({
    refreshToken: "r",
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "s1", store_name: "Kiosco Ana", currency: "BOB", locale: "es-BO", country: "BO" } as never,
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
  it("limpia la categoría y el lugar como la web", () => {
    expect(categoryBody({ name: "  Pan   dulce ", sku_prefix: " pan " })).toEqual({ name: "Pan dulce", sku_prefix: "PAN" });
    expect(cleanLocation({ zone: " Pasillo   2 ", shelf: " ", level: "" })).toEqual({ zone: "Pasillo 2", shelf: "", level: "" });
  });

  it("pasa el PDF de base64 a bytes", () => {
    expect(Array.from(base64ToBytes("JVBERi0="))).toEqual([37, 80, 68, 70, 45]);
  });

  it("repite cada producto según la cantidad", () => {
    const items = labelItems([{ product: mockLeche, quantity: 3 }], (price) => `Bs. ${price}`);
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({ name: "Leche Pil", code: "7771234", sku: "LAC000001", category: "Lácteos", price: "Bs. 8.50" });
  });
});

describe("Categorías", () => {
  it("lista las activas primero, con su próximo SKU", async () => {
    await renderWith(<CategoriesScreen />);
    expect(await screen.findByText("1 categoría activa")).toBeTruthy();
    expect(screen.getByText("Prefijo LAC · próximo LAC000005")).toBeTruthy();
    expect(screen.getByText("Desactivada")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("categories-add"));
    expect(mockRouter.push).toHaveBeenCalledWith("/ajustes/categorias/nueva");
  });

  it("sugiere el prefijo del nombre y crea la categoría", async () => {
    await renderWith(<CategoryFormScreen />);
    await fireEvent.changeText(screen.getByTestId("category-name"), "Bebidas");
    expect(screen.getByTestId("category-prefix").props.value).toBe("BEB");
    expect(screen.getByText("Próximo SKU: BEB000001")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("category-save"));
    await waitFor(() => expect(calls("POST", "/product-categories")).toHaveLength(1));
    expect(calls("POST", "/product-categories")[0][1].body).toEqual({ name: "Bebidas", sku_prefix: "BEB" });
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
  });

  it("el prefijo repetido (409) se muestra en su campo", async () => {
    serve({ "POST /product-categories": new ApiError("Ya existe una categoría con ese prefijo", 409, "http") });
    await renderWith(<CategoryFormScreen />);
    await fireEvent.changeText(screen.getByTestId("category-name"), "Lácteos 2");
    await fireEvent.changeText(screen.getByTestId("category-prefix"), "lac");
    await fireEvent.press(screen.getByTestId("category-save"));
    expect(await screen.findByText("Ya existe una categoría con ese prefijo SKU.")).toBeTruthy();
  });

  it("editar mantiene el prefijo y muestra el número que sigue", async () => {
    await renderWith(<CategoryFormScreen categoryId="c1" />);
    expect((await screen.findByTestId("category-prefix")).props.value).toBe("LAC");
    await fireEvent.changeText(screen.getByTestId("category-name"), "Lácteos y quesos");
    expect(screen.getByTestId("category-prefix").props.value).toBe("LAC");
    expect(screen.getByText("Próximo SKU: LAC000005")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("category-save"));
    await waitFor(() => expect(calls("PATCH", "/product-categories/c1")).toHaveLength(1));
  });
});

describe("Lugares", () => {
  it("lista los lugares con cuántos productos tienen", async () => {
    await renderWith(<LocationsScreen />);
    expect(await screen.findByText("Pasillo 1 · A")).toBeTruthy();
    expect(screen.getByText("3 productos")).toBeTruthy();
    expect(screen.getByText("Sin productos")).toBeTruthy();
  });

  it("no deja nivel sin estante y manda vacío como null", async () => {
    await renderWith(<LocationFormScreen />);
    await fireEvent.changeText(screen.getByTestId("location-zone"), "Pasillo 2");
    await fireEvent.changeText(screen.getByTestId("location-level"), "3");
    await fireEvent.press(screen.getByTestId("location-save"));
    expect(await screen.findByText("Para poner un nivel, primero escribe el estante")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("location-level"), "");
    expect(screen.getByText("Al vender se ve: Pasillo 2")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("location-save"));
    await waitFor(() => expect(calls("POST", "/store-locations")).toHaveLength(1));
    expect(calls("POST", "/store-locations")[0][1].body).toEqual({ zone: "Pasillo 2", shelf: null, level: null });
  });

  it("el lugar repetido (409) va en Zona", async () => {
    serve({ "POST /store-locations": new ApiError("Ese lugar ya existe", 409, "http") });
    await renderWith(<LocationFormScreen />);
    await fireEvent.changeText(screen.getByTestId("location-zone"), "Depósito");
    await fireEvent.press(screen.getByTestId("location-save"));
    expect(await screen.findByText("Ese lugar ya existe.")).toBeTruthy();
  });
});

describe("Etiquetas", () => {
  it("busca, elige con código y cuenta etiquetas y hojas", async () => {
    await renderWith(<LabelsScreen />);
    await fireEvent.changeText(screen.getByTestId("labels-search"), "pan");
    expect(await screen.findByText("Sin código: agrégale uno para su etiqueta")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("labels-search"), "leche");
    await fireEvent.press(await screen.findByTestId("labels-result-p1"));
    expect(screen.getByTestId("labels-summary").props.children).toBe("1 etiqueta · 1 hoja");
  });

  it("imprime una hoja con el nombre, el precio y el QR", async () => {
    await renderWith(<LabelsScreen productId="p1" />);
    expect(await screen.findByText("Leche Pil")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("labels-print"));
    await waitFor(() => expect(Print.printAsync).toHaveBeenCalledTimes(1));
    const { html } = Print.printAsync.mock.calls[0][0] as { html: string };
    expect(html).toContain("Leche Pil");
    expect(html).toContain("Bs. 8.50");
    expect(html).toContain("<svg");
    expect(html).toContain("Cod: 7771234");
  });

  it("comparte el PDF del tamaño del papel", async () => {
    await renderWith(<LabelsScreen productId="p1" />);
    await screen.findByText("Leche Pil");
    await fireEvent.press(screen.getByTestId("labels-page-A4"));
    await fireEvent.press(screen.getByTestId("labels-share"));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith("file:///cache/etiquetas.pdf", expect.objectContaining({ mimeType: "application/pdf" })));
    expect(Print.printToFileAsync.mock.calls[0][0]).toMatchObject({ width: 595, height: 842, base64: true });
  });

  it("si no se puede compartir, lo dice junto a los botones", async () => {
    Sharing.shareAsync.mockRejectedValueOnce(new Error("Not allowed to read file under given URL."));
    await renderWith(<LabelsScreen productId="p1" />);
    await screen.findByText("Leche Pil");
    await fireEvent.press(screen.getByTestId("labels-share"));
    expect(await screen.findByText("Not allowed to read file under given URL.")).toBeTruthy();
  });

  it("solo el dueño", async () => {
    signIn("cashier");
    await renderWith(<LabelsScreen />);
    expect(screen.getByText("Solo el dueño")).toBeTruthy();
  });
});
