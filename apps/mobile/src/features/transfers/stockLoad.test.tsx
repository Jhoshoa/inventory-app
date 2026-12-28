import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { useSession } from "@/session/sessionStore";
import { StockLoadScreen } from "./StockLoadScreen";

jest.mock("@/data/api", () => {
  const { ApiError } = jest.requireActual("@/data/api/errors");
  return { api: { request: jest.fn() }, ApiError };
});
jest.mock("@/data/sync/syncEngine", () => ({ syncNow: jest.fn(), useSyncStatus: () => 0 }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: () => true }));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
let mockFileText: string | Error = "";
jest.mock("expo-file-system", () => ({
  File: jest.fn().mockImplementation(() => ({
    text: async () => {
      if (mockFileText instanceof Error) throw mockFileText;
      return mockFileText;
    },
  })),
}));

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const { syncNow } = jest.requireMock("@/data/sync/syncEngine") as { syncNow: jest.Mock };
const { getDocumentAsync } = jest.requireMock("expo-document-picker") as { getDocumentAsync: jest.Mock };

const ROWS = [
  { line: 2, code: "ARR-1", quantity: 24, product_id: "p1", product_name: "Arroz", current: 5, error: null },
  { line: 3, code: "777", quantity: 12, product_id: "p2", product_name: "Leche", current: 0, error: null },
];
let canSend = true;
let checkResponse: Record<string, unknown> = { rows: ROWS, errors: 0, units: 36, applied: false, load_key: "k1", already_applied: false, repeat: null };
let applyResponse: Record<string, unknown> | Error = { rows: ROWS, errors: 0, units: 36, applied: true, load_key: "k1", already_applied: false, repeat: null };
const posts: Record<string, unknown>[] = [];

function fakeApi(path: string, options: { body?: Record<string, unknown> } = {}) {
  if (path === "/stock-transfers/summary") return Promise.resolve({ incoming: 0, outgoing: 0, drafts: 0, can_send: canSend, branch_read_only: false });
  if (path === "/stock-loads") {
    posts.push(options.body ?? {});
    if (!options.body?.apply) return Promise.resolve(checkResponse);
    return applyResponse instanceof Error ? Promise.reject(applyResponse) : Promise.resolve(applyResponse);
  }
  return Promise.reject(new Error(`sin respuesta para ${path}`));
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function pickFile(text: string | Error, name = "llegada.csv", size = typeof text === "string" ? text.length : 10) {
  mockFileText = text;
  getDocumentAsync.mockResolvedValue({ canceled: false, assets: [{ uri: `file:///cache/${name}`, name, size }] });
}

beforeEach(() => {
  jest.clearAllMocks();
  posts.length = 0;
  canSend = true;
  checkResponse = { rows: ROWS, errors: 0, units: 36, applied: false, load_key: "k1", already_applied: false, repeat: null };
  applyResponse = { rows: ROWS, errors: 0, units: 36, applied: true, load_key: "k1", already_applied: false, repeat: null };
  api.request.mockImplementation(fakeApi);
  useSession.setState({
    user: { id: "u1", email: "ana@tienda.test", role: "manager", store_id: "s1", store_name: "Tienda Ana", branch_id: "b1", branch_name: "Centro", branches_count: 2, currency: "BOB", locale: "es-BO", country: "BO" } as never,
  });
});

describe("Cargar por planilla", () => {
  it("revisa la planilla en el servidor y suma con la clave de la revisión", async () => {
    pickFile("codigo;cantidad\nARR-1;24\n777;12\n");
    await renderWith(<StockLoadScreen />);
    await fireEvent.press(await screen.findByTestId("stock-load-pick"));
    expect(await screen.findByTestId("stock-load-title")).toHaveTextContent("2 productos · 36 u.");
    expect(screen.getByText("5 → 29")).toBeTruthy();
    expect(posts[0]).toEqual({ rows: [{ line: 2, code: "ARR-1", quantity: 24 }, { line: 3, code: "777", quantity: 12 }], apply: false, load_key: null, confirm_repeat: false });
    await fireEvent.press(screen.getByTestId("stock-load-apply"));
    expect(await screen.findByText("Listo: se sumaron 36 u. a Centro")).toBeTruthy();
    expect(posts[1]).toMatchObject({ apply: true, load_key: "k1", confirm_repeat: false });
    expect(screen.getByText("ahora 29")).toBeTruthy();
    expect(syncNow).toHaveBeenCalled();
    expect(screen.queryByTestId("stock-load-apply")).toBeNull();
  });

  it("con filas en rojo no deja cargar", async () => {
    checkResponse = { rows: [{ ...ROWS[0], line: 2, code: "NO-EXISTE", product_id: null, product_name: null, current: null, error: "No hay un producto con ese código" }], errors: 1, units: 0, applied: false, load_key: null, already_applied: false, repeat: null };
    pickFile("NO-EXISTE,3");
    await renderWith(<StockLoadScreen />);
    await fireEvent.press(await screen.findByTestId("stock-load-pick"));
    expect(await screen.findByText("1 fila tiene error · no se carga nada")).toBeTruthy();
    expect(screen.getByText("NO-EXISTE: No hay un producto con ese código")).toBeTruthy();
    expect(screen.queryByTestId("stock-load-apply")).toBeNull();
  });

  it("avisa si el mismo archivo ya se cargó y pide confirmar", async () => {
    checkResponse = { ...checkResponse, repeat: { loaded_at: "2026-12-28T14:00:00Z", units: 36 } };
    pickFile("ARR-1,24\n777,12");
    await renderWith(<StockLoadScreen />);
    await fireEvent.press(await screen.findByTestId("stock-load-pick"));
    expect(await screen.findByText("Este archivo ya se cargó")).toBeTruthy();
    await fireEvent.press(screen.getByText("Sí, sumar otra vez 36 u."));
    await waitFor(() => expect(posts[1]).toMatchObject({ apply: true, confirm_repeat: true }));
  });

  it("si se corta la señal al cargar, Reintentar usa la misma clave", async () => {
    applyResponse = new Error("Network request failed");
    pickFile("ARR-1,24\n777,12");
    await renderWith(<StockLoadScreen />);
    await fireEvent.press(await screen.findByTestId("stock-load-pick"));
    await fireEvent.press(await screen.findByTestId("stock-load-apply"));
    expect(await screen.findByText(/No se pudo confirmar la carga/)).toBeTruthy();
    applyResponse = { ...checkResponse, applied: false, already_applied: true };
    await fireEvent.press(screen.getByText("Reintentar"));
    expect(await screen.findByText("Ya estaba cargado: 36 u. (no se sumó otra vez)")).toBeTruthy();
    expect(posts.filter((body) => body.apply).map((body) => body.load_key)).toEqual(["k1", "k1"]);
  });

  it("un Excel o un archivo grande no se manda", async () => {
    pickFile("x", "stock.xlsx");
    await renderWith(<StockLoadScreen />);
    await fireEvent.press(await screen.findByTestId("stock-load-pick"));
    expect(await screen.findByText(/Guárdalo como CSV/)).toBeTruthy();
    pickFile("ARR-1,1", "grande.csv", 2_000_000);
    await fireEvent.press(screen.getByTestId("stock-load-pick"));
    expect(await screen.findByText("El archivo es muy grande (máximo 1 MB).")).toBeTruthy();
    expect(posts).toHaveLength(0);
  });

  it("en Expo Go, si el archivo no se deja leer, lo lee con fetch", async () => {
    pickFile(new Error("Missing 'READ' permission for accessing the file."));
    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, status: 200, text: async () => "ARR-1,24\n777,12" } as Response);
    await renderWith(<StockLoadScreen />);
    await fireEvent.press(await screen.findByTestId("stock-load-pick"));
    expect(await screen.findByTestId("stock-load-title")).toHaveTextContent("2 productos · 36 u.");
    expect(fetchSpy).toHaveBeenCalledWith("file:///cache/llegada.csv");
    fetchSpy.mockRestore();
  });

  it("sin Multi-sucursal o siendo cajero no se puede", async () => {
    canSend = false;
    await renderWith(<StockLoadScreen />);
    expect(await screen.findByText("No disponible")).toBeTruthy();
  });
});
