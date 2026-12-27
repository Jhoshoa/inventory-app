import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Alert } from "react-native";
import { saveTransferRequest, transferStepRequest } from "@/data/queries/transfers";
import { useSession } from "@/session/sessionStore";
import { QuantityStepper } from "@/ui";
import { TransferDetailScreen } from "./TransferDetailScreen";
import { TransferFormScreen } from "./TransferFormScreen";
import { TransfersScreen } from "./TransfersScreen";
import { firstBox, summaryText } from "./transferView";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));
jest.mock("@/data/api", () => {
  const { ApiError } = jest.requireActual("@/data/api/errors");
  return { api: { request: jest.fn() }, ApiError };
});
jest.mock("@/data/sync/syncEngine", () => ({ syncNow: jest.fn(), useSyncStatus: () => 0 }));
jest.mock("@/features/sync/useConnection", () => ({ useIsOnline: jest.fn(() => true) }));
jest.mock("@/features/products/useCatalog", () => ({ useCatalogSearch: jest.fn() }));
jest.mock("@/data/db/database", () => ({ openCatalog: jest.fn() }));
jest.mock("@/features/products/CodeScannerModal", () => ({ CodeScannerModal: () => null }));
jest.mock("@shopify/flash-list", () => {
  const { FlatList } = jest.requireActual("react-native");
  return { FlashList: FlatList };
});

const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };
const { syncNow } = jest.requireMock("@/data/sync/syncEngine") as { syncNow: jest.Mock };
const { useIsOnline } = jest.requireMock("@/features/sync/useConnection") as { useIsOnline: jest.Mock };
const { useCatalogSearch } = jest.requireMock("@/features/products/useCatalog") as { useCatalogSearch: jest.Mock };
const { openCatalog } = jest.requireMock("@/data/db/database") as { openCatalog: jest.Mock };

const arroz = { id: "arroz", name: "Arroz", stock: 5, unit: "kg" };

function transfer(extra: Record<string, unknown> = {}) {
  return {
    id: "t1",
    code: "TR-0001",
    number: 1,
    status: "sent",
    from_branch_id: "principal",
    from_branch_name: "Principal",
    to_branch_id: "centro",
    to_branch_name: "Centro",
    note: null,
    products: 2,
    units: 22,
    missing: 0,
    created_at: "2026-12-27T13:00:00Z",
    created: { name: "Ana", at: "2026-12-27T13:00:00Z" },
    sent: { name: "Ana", at: "2026-12-27T13:05:00Z" },
    received: null,
    cancelled: null,
    items: [
      { product_id: "arroz", product_name: "Arroz", sku: null, unit: "kg", quantity: 10, quantity_received: null, difference_reason: null, batches: [] },
      { product_id: "leche", product_name: "Leche", sku: null, unit: "unidad", quantity: 12, quantity_received: null, difference_reason: null, batches: [{ expires_on: "2027-01-10", quantity: 12 }] },
    ],
    ...extra,
  };
}

let summary: Record<string, unknown> | null = { incoming: 1, outgoing: 0, drafts: 0, can_send: true, branch_read_only: false };
let detail = transfer();
let failNext: { path: string; status: number; message: string } | null = null;
const calls: { path: string; method?: string; body?: unknown; query?: unknown }[] = [];

function fakeApi(path: string, options: { method?: string; body?: unknown; query?: Record<string, unknown> } = {}) {
  calls.push({ path, method: options.method, body: options.body, query: options.query });
  const { ApiError } = jest.requireActual("@/data/api/errors");
  if (failNext && path === failNext.path) {
    const error = new ApiError(failNext.message, failNext.status, "http");
    failNext = null;
    return Promise.reject(error);
  }
  if (path === "/stock-transfers/summary") return summary ? Promise.resolve(summary) : Promise.reject(new ApiError("No", 403, "http"));
  if (path === "/stock-transfers/destinations") return Promise.resolve({ items: [{ id: "centro", name: "Centro" }] });
  if (path === "/stock-transfers" && !options.method) {
    return Promise.resolve({ items: [detail], total: 1, limit: 20, offset: 0 });
  }
  if (path === "/stock-transfers" && options.method === "POST") return Promise.resolve(transfer({ id: "t-new", code: "TR-0002", status: "draft", sent: null }));
  if (path === "/stock-transfers/t-new" && options.method === "PUT") return Promise.resolve(transfer({ id: "t-new", code: "TR-0002", status: "draft", sent: null }));
  if (path === "/stock-transfers/t-new/send") return Promise.resolve(transfer({ id: "t-new", code: "TR-0002" }));
  if (path === "/stock-transfers/t1" && options.method === "PUT") return Promise.resolve({ ...detail, units: 11 });
  if (path === "/stock-transfers/t1") return Promise.resolve(detail);
  if (path === "/stock-transfers/t1/receive") return Promise.resolve(transfer({ status: "received", missing: 2, received: { name: "Beto", at: "2026-12-27T15:00:00Z" } }));
  if (path === "/stock-transfers/t1/send") return Promise.resolve(transfer());
  if (path === "/stock-transfers/t1/cancel") return Promise.resolve(transfer({ status: "cancelled", cancelled: { name: "Ana", at: "2026-12-27T15:00:00Z" } }));
  return Promise.reject(new Error(`sin respuesta para ${path}`));
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function signIn(role: string, branch: "principal" | "centro", extra: Record<string, unknown> = {}) {
  useSession.setState({
    user: {
      id: "u1",
      email: "ana@tienda.test",
      role,
      store_id: "store-a",
      store_name: "Tienda Ana",
      branch_id: branch,
      branch_name: branch === "principal" ? "Principal" : "Centro",
      branches_count: 2,
      currency: "BOB",
      locale: "es-BO",
      country: "BO",
      ...extra,
    },
  });
}

beforeEach(() => {
  calls.length = 0;
  failNext = null;
  summary = { incoming: 1, outgoing: 0, drafts: 0, can_send: true, branch_read_only: false };
  detail = transfer();
  mockParams = {};
  jest.clearAllMocks();
  useIsOnline.mockReturnValue(true);
  useCatalogSearch.mockImplementation((query: string) => ({ data: { pages: [query ? [arroz] : []] }, isPending: false }));
  openCatalog.mockResolvedValue({ findByCode: jest.fn(async (code: string) => (code === "QR-ARROZ" ? arroz : null)), getById: jest.fn(async () => arroz) });
  api.request.mockImplementation(fakeApi);
});

describe("reglas sin pantalla", () => {
  it("los pedidos son los mismos que arma la web", () => {
    const items = [{ productId: "arroz", quantity: 3 }];
    expect(saveTransferRequest({ mode: "create", toBranchId: "centro", items, note: " ", clientKey: "k-12345678" })).toEqual({
      path: "/stock-transfers",
      method: "POST",
      body: { to_branch_id: "centro", items: [{ product_id: "arroz", quantity: 3 }], note: null, client_key: "k-12345678" },
    });
    expect(saveTransferRequest({ mode: "edit", transferId: "t1", items, note: "Camioneta" })).toEqual({
      path: "/stock-transfers/t1",
      method: "PUT",
      body: { items: [{ product_id: "arroz", quantity: 3 }], note: "Camioneta" },
    });
    expect(transferStepRequest({ kind: "send", id: "t1" })).toEqual({ path: "/stock-transfers/t1/send" });
    expect(transferStepRequest({ kind: "receive", id: "t1", items: [] })).toEqual({ path: "/stock-transfers/t1/receive", body: { items: [] } });
  });

  it("se abre en lo que llega y dice qué hay en Más", () => {
    expect(firstBox({ incoming: 2 })).toBe("incoming");
    expect(firstBox({ incoming: 0 })).toBe("all");
    expect(firstBox(null)).toBe("all");
    expect(summaryText({ incoming: 2, outgoing: 1, drafts: 1 })).toBe("2 por recibir · 1 en camino · 1 borrador");
    expect(summaryText({ incoming: 0, outgoing: 0, drafts: 0 })).toBe("Enviar y recibir stock entre sucursales");
  });

  it("la cantidad escrita se aplica dentro de los límites", async () => {
    const onChange = jest.fn();
    await render(<QuantityStepper value={3} min={0} max={10} name="Arroz" onChange={onChange} testID="q" />);
    await fireEvent(screen.getByTestId("q-value"), "endEditing", { nativeEvent: { text: "40" } });
    expect(onChange).toHaveBeenLastCalledWith(10);
    await fireEvent.press(screen.getByTestId("q-minus"));
    expect(onChange).toHaveBeenLastCalledWith(2);
  });
});

describe("lista", () => {
  it("en la sucursal destino abre en Por recibir y marca la que llega", async () => {
    signIn("cashier", "centro");
    summary = { incoming: 1, outgoing: 0, drafts: 0, can_send: false, branch_read_only: false };
    await renderWith(<TransfersScreen />);
    expect(await screen.findByText("Por recibir", { exact: false })).toBeTruthy();
    expect(await screen.findByText("TR-0001 · de Principal")).toBeTruthy();
    // Sin permiso de enviar no hay "Nueva transferencia".
    expect(screen.queryByTestId("transfer-new")).toBeNull();
    await waitFor(() => expect(calls.find((call) => call.path === "/stock-transfers")?.query).toMatchObject({ box: "incoming" }));
    await fireEvent.press(screen.getByTestId("transfer-TR-0001"));
    expect(mockRouter.push).toHaveBeenCalledWith("/transferencias/t1");
  });

  it("sin conexión no inventa una lista", async () => {
    signIn("owner", "principal");
    useIsOnline.mockReturnValue(false);
    await renderWith(<TransfersScreen />);
    expect(screen.getByText("Sin conexión")).toBeTruthy();
  });
});

describe("recibir", () => {
  it("si llegó menos pide por qué y manda lo que llegó de cada producto", async () => {
    signIn("cashier", "centro");
    mockParams = { id: "t1" };
    await renderWith(<TransferDetailScreen />);
    expect(await screen.findByText("Recibir")).toBeTruthy();
    // El cajero en la sucursal destino no cancela ni envía.
    expect(screen.queryByTestId("transfer-cancel")).toBeNull();

    await fireEvent.press(screen.getByTestId("arrived-leche-minus"));
    await fireEvent.press(screen.getByTestId("arrived-leche-minus"));
    expect(screen.getByText("Di por qué faltó")).toBeTruthy();
    expect(screen.getByTestId("receive-total")).toHaveTextContent(/Entran 20 u\. a Centro/);

    await fireEvent.press(screen.getByTestId("reason-leche-damaged"));
    await fireEvent.press(screen.getByTestId("transfer-receive"));
    await waitFor(() => expect(calls.some((call) => call.path === "/stock-transfers/t1/receive")).toBe(true));
    expect(calls.find((call) => call.path === "/stock-transfers/t1/receive")?.body).toEqual({
      items: [
        { product_id: "arroz", quantity_received: 10, reason: null },
        { product_id: "leche", quantity_received: 10, reason: "damaged" },
      ],
    });
    expect(await screen.findByText("Recibida: entraron 20 u. a Centro")).toBeTruthy();
    // Entró stock: el catálogo del teléfono se baja otra vez.
    expect(syncNow).toHaveBeenCalled();
  });

  it("si llegó todo manda la recepción vacía", async () => {
    signIn("manager", "centro");
    mockParams = { id: "t1" };
    await renderWith(<TransferDetailScreen />);
    await fireEvent.press(await screen.findByTestId("transfer-receive"));
    await waitFor(() => expect(calls.find((call) => call.path === "/stock-transfers/t1/receive")?.body).toEqual({ items: [] }));
  });

  it("si la API se niega muestra su mensaje", async () => {
    signIn("cashier", "centro");
    mockParams = { id: "t1" };
    failNext = { path: "/stock-transfers/t1/receive", status: 403, message: "No tienes permiso para recibir transferencias." };
    await renderWith(<TransferDetailScreen />);
    await fireEvent.press(await screen.findByTestId("transfer-receive"));
    expect(await screen.findByText("No tienes permiso para recibir transferencias.")).toBeTruthy();
  });
});

describe("enviar y cancelar", () => {
  it("la sucursal que envía cancela lo que está en camino después de confirmar", async () => {
    signIn("owner", "principal");
    mockParams = { id: "t1" };
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_title, _body, buttons) => buttons?.[1]?.onPress?.());
    await renderWith(<TransferDetailScreen />);
    // Lo que está en camino ya no se recibe desde acá ni se edita.
    expect(await screen.findByTestId("transfer-cancel")).toBeTruthy();
    expect(screen.queryByText("Recibir")).toBeNull();
    expect(screen.queryByTestId("transfer-edit")).toBeNull();
    await fireEvent.press(screen.getByTestId("transfer-cancel"));
    expect(alert.mock.calls[0][1]).toBe("Las 22 u. vuelven a Principal, a los mismos lotes.");
    expect(await screen.findByText("TR-0001 cancelada")).toBeTruthy();
    alert.mockRestore();
  });

  it("un borrador se envía desde el detalle", async () => {
    signIn("owner", "principal");
    detail = transfer({ status: "draft", sent: null });
    mockParams = { id: "t1" };
    await renderWith(<TransferDetailScreen />);
    expect(await screen.findByTestId("transfer-edit")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("transfer-send"));
    expect(await screen.findByText("TR-0001 enviada a Centro")).toBeTruthy();
    // Ya enviada: no se edita ni se vuelve a enviar.
    expect(screen.queryByTestId("transfer-edit")).toBeNull();
    expect(screen.queryByTestId("transfer-send")).toBeNull();
  });
});

describe("nueva transferencia", () => {
  it("busca, no deja enviar más de lo que hay y envía con una sola clave", async () => {
    signIn("owner", "principal");
    await renderWith(<TransferFormScreen />);
    await fireEvent.changeText(await screen.findByTestId("transfer-search"), "arr");
    await fireEvent.press(await screen.findByTestId("result-arroz"));
    expect(screen.getByText("Hay 5 en Principal")).toBeTruthy();

    await fireEvent(screen.getByTestId("qty-arroz-value"), "endEditing", { nativeEvent: { text: "7" } });
    expect(await screen.findByText("Corrige 1 producto")).toBeTruthy();
    expect(screen.getByText("Hay 5 en Principal: pides 7")).toBeTruthy();
    await fireEvent(screen.getByTestId("qty-arroz-value"), "endEditing", { nativeEvent: { text: "4" } });

    await fireEvent.changeText(screen.getByTestId("transfer-note"), "Camioneta");
    await fireEvent.press(screen.getByTestId("transfer-submit-send"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/transferencias/t-new"));
    const create = calls.find((call) => call.path === "/stock-transfers" && call.method === "POST")?.body as Record<string, unknown>;
    // Una sola sucursal destino: queda elegida.
    expect(create).toMatchObject({ to_branch_id: "centro", items: [{ product_id: "arroz", quantity: 4 }], note: "Camioneta" });
    expect(String(create.client_key).length).toBeGreaterThanOrEqual(8);
    expect(calls.some((call) => call.path === "/stock-transfers/t-new/send")).toBe(true);
  });

  it("si el envío falla el borrador queda y el reintento no crea otro", async () => {
    signIn("owner", "principal");
    failNext = { path: "/stock-transfers/t-new/send", status: 409, message: "No alcanza el stock de Arroz." };
    await renderWith(<TransferFormScreen />);
    await fireEvent.changeText(await screen.findByTestId("transfer-search"), "arr");
    await fireEvent.press(await screen.findByTestId("result-arroz"));
    await fireEvent.press(screen.getByTestId("transfer-submit-send"));
    expect(await screen.findByText("No alcanza el stock de Arroz. El borrador TR-0002 quedó guardado.")).toBeTruthy();

    await fireEvent.press(screen.getByTestId("transfer-submit-send"));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/transferencias/t-new"));
    expect(calls.filter((call) => call.path === "/stock-transfers" && call.method === "POST")).toHaveLength(1);
    expect(calls.some((call) => call.path === "/stock-transfers/t-new" && call.method === "PUT")).toBe(true);
  });

  it("editar un borrador guarda con PUT y vuelve al detalle", async () => {
    signIn("owner", "principal");
    detail = transfer({ status: "draft", sent: null });
    mockParams = { id: "t1" };
    openCatalog.mockResolvedValue({ findByCode: jest.fn(), getById: jest.fn(async (id: string) => ({ ...arroz, id, stock: 40 })) });
    await renderWith(<TransferFormScreen />);
    // El stock de cada línea sale del catálogo local.
    expect(await screen.findAllByText("Hay 40 en Principal")).toHaveLength(2);
    await fireEvent.press(screen.getByTestId("qty-leche-minus"));
    await fireEvent.press(screen.getByTestId("transfer-submit-draft"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockRouter.replace).not.toHaveBeenCalled();
    const put = calls.find((call) => call.path === "/stock-transfers/t1" && call.method === "PUT")?.body as Record<string, unknown>;
    expect(put).toMatchObject({ items: [{ product_id: "arroz", quantity: 10 }, { product_id: "leche", quantity: 11 }] });
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("pide al menos un producto antes de guardar", async () => {
    signIn("owner", "principal");
    await renderWith(<TransferFormScreen />);
    await fireEvent.press(await screen.findByTestId("transfer-submit-draft"));
    expect(await screen.findByText("Agrega al menos un producto.")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("sin permiso de enviar lo explica en vez del formulario", async () => {
    signIn("cashier", "centro");
    summary = { incoming: 1, outgoing: 0, drafts: 0, can_send: false, branch_read_only: false };
    await renderWith(<TransferFormScreen />);
    expect(await screen.findByText("No puedes enviar transferencias")).toBeTruthy();
  });
});
