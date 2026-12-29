import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useSession } from "@/session/sessionStore";
import { ProductImportScreen } from "./ProductImportScreen";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => true }));
const mockPick = jest.fn();
jest.mock("expo-document-picker", () => ({ getDocumentAsync: (...args: unknown[]) => mockPick(...args) }));
let mockText = "";
jest.mock("@/features/transfers/stockFile", () => ({ readText: async () => mockText }));
const mockShare = jest.fn();
jest.mock("expo-sharing", () => ({ isAvailableAsync: async () => true, shareAsync: (...args: unknown[]) => mockShare(...args) }));
const mockWrite = jest.fn();
jest.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: jest.fn().mockImplementation((_dir: string, name: string) => ({ uri: `file:///${name}`, exists: false, create: jest.fn(), delete: jest.fn(), write: mockWrite })),
}));
const mockImport = jest.fn();
jest.mock("@/data/queries/products", () => ({ useImportProducts: () => ({ mutateAsync: mockImport }) }));

function renderScreen(role = "owner", extra: Record<string, unknown> = {}) {
  useSession.setState({
    user: { id: "u1", email: "ana@tienda.test", role, store_id: "store-a", store_name: "Tienda Ana", currency: "BOB", locale: "es-BO", country: "BO", ...extra } as never,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProductImportScreen />
    </QueryClientProvider>,
  );
}

const csv = "name,price,stock\nLeche,7.50,24\nPan,1,10\n";
const asset = (name = "productos.csv", size = 120) => ({ canceled: false, assets: [{ uri: `file:///${name}`, name, size }] });
const job = (extra: Record<string, unknown>) => ({ id: "j1", status: "completed", total_rows: 2, imported_count: 0, error_count: 0, errors: [], filename: "productos.csv", created_at: "", completed_at: "", ...extra });

beforeEach(() => {
  jest.clearAllMocks();
  mockText = csv;
});

describe("Importar productos desde CSV (como la web)", () => {
  it("solo el dueño", async () => {
    await renderScreen("cashier");
    expect(screen.getByText("Solo el dueño")).toBeTruthy();
  });

  it("con el plan vencido no deja cargar", async () => {
    await renderScreen("owner", { access_level: "read_only" });
    expect(screen.queryByTestId("import-choose")).toBeNull();
  });

  it("elige el archivo, cuenta las filas e importa", async () => {
    mockPick.mockResolvedValue(asset());
    mockImport.mockResolvedValue(job({ imported_count: 2 }));
    await renderScreen();
    expect(screen.getByTestId("import-start")).toBeDisabled();
    await fireEvent.press(screen.getByTestId("import-choose"));
    await waitFor(() => expect(screen.getByTestId("import-file")).toHaveTextContent(/productos\.csv/));
    expect(screen.getByText("Importar 2 productos")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("import-start"));
    await waitFor(() => expect(screen.getByText("Se importaron 2 productos")).toBeTruthy());
    expect(mockImport).toHaveBeenCalledWith({ uri: "file:///productos.csv", name: "productos.csv" });
    await fireEvent.press(screen.getByTestId("import-done"));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it("abierta desde un enlace (sin pantalla atrás), Ver productos va a la lista", async () => {
    mockRouter.canGoBack.mockReturnValue(false);
    mockPick.mockResolvedValue(asset());
    mockImport.mockResolvedValue(job({ imported_count: 2 }));
    await renderScreen();
    await fireEvent.press(screen.getByTestId("import-choose"));
    await waitFor(() => expect(screen.getByTestId("import-file")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("import-start"));
    await waitFor(() => expect(screen.getByTestId("import-done")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("import-done"));
    expect(mockRouter.replace).toHaveBeenCalledWith("/productos");
    mockRouter.canGoBack.mockReturnValue(true);
  });

  it("revisa el archivo antes de subirlo: Excel, extensión, vacío", async () => {
    await renderScreen();
    mockPick.mockResolvedValue(asset("productos.xlsx"));
    await fireEvent.press(screen.getByTestId("import-choose"));
    await waitFor(() => expect(screen.getByTestId("import-file-error")).toHaveTextContent(/Es un archivo de Excel/));
    mockPick.mockResolvedValue(asset("productos.txt"));
    await fireEvent.press(screen.getByTestId("import-choose"));
    await waitFor(() => expect(screen.getByTestId("import-file-error")).toHaveTextContent("Selecciona un archivo con extensión .csv"));
    mockText = "name,price,stock\n";
    mockPick.mockResolvedValue(asset());
    await fireEvent.press(screen.getByTestId("import-choose"));
    await waitFor(() => expect(screen.getByTestId("import-file-error")).toHaveTextContent("El archivo no tiene filas con productos."));
    expect(screen.getByTestId("import-start")).toBeDisabled();
    expect(mockImport).not.toHaveBeenCalled();
  });

  it("si una fila falla no se importa nada y muestra fila (de la planilla), campo y motivo", async () => {
    mockPick.mockResolvedValue(asset());
    mockImport.mockResolvedValue(job({ error_count: 1, errors: [{ row: 2, field: "price", message: "Precio inválido" }] }));
    await renderScreen();
    await fireEvent.press(screen.getByTestId("import-choose"));
    await waitFor(() => expect(screen.getByTestId("import-file")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("import-start"));
    await waitFor(() => expect(screen.getByText("No se importó ningún producto")).toBeTruthy());
    expect(screen.getByText("Fila 3 · price")).toBeTruthy();
    expect(screen.getByText("Precio inválido")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("import-share-errors"));
    await waitFor(() => expect(mockShare).toHaveBeenCalledWith("file:///errores-importacion.csv", expect.objectContaining({ mimeType: "text/csv" })));
    expect(mockWrite.mock.calls[0][0]).toContain("3,price,Precio inválido");
  });

  it("comparte la plantilla con las columnas del importador", async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId("import-template"));
    await waitFor(() => expect(mockShare).toHaveBeenCalledWith("file:///plantilla-productos.csv", expect.anything()));
    expect(mockWrite.mock.calls[0][0]).toContain("name,price,stock,category,sku,unit");
  });

  it("si la API falla, lo dice y deja reintentar", async () => {
    mockPick.mockResolvedValue(asset());
    mockImport.mockRejectedValue(new Error("Sin conexión con el servidor"));
    await renderScreen();
    await fireEvent.press(screen.getByTestId("import-choose"));
    await waitFor(() => expect(screen.getByTestId("import-file")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("import-start"));
    await waitFor(() => expect(screen.getByText("Sin conexión con el servidor")).toBeTruthy());
    expect(screen.getByTestId("import-start")).not.toBeDisabled();
  });
});
