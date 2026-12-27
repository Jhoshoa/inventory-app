import type { PosProduct } from "@inventory/core/pos";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useSession } from "@/session/sessionStore";
import { usePosCart } from "./cartStore";
import { CheckoutScreen } from "./CheckoutScreen";
import { usePosOrder } from "./orderStore";

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "uuid" }));
jest.mock("@/data/db/database", () => ({
  openCatalog: jest.fn(async () => ({ getById: async () => null })),
}));
jest.mock("@/data/sync/syncEngine", () => ({
  queueSale: jest.fn(),
  flushNow: jest.fn(),
  getSale: jest.fn(),
  discardSale: jest.fn(),
  syncNow: jest.fn(),
}));
jest.mock("@/data/api", () => {
  const { ApiError } = jest.requireActual("@/data/api/errors");
  return { api: { request: jest.fn() }, ApiError };
});
const sync = jest.requireMock("@/data/sync/syncEngine") as Record<string, jest.Mock>;
const { api } = jest.requireMock("@/data/api") as { api: { request: jest.Mock } };

const arroz: PosProduct = {
  id: "p1",
  name: "Arroz 1kg",
  price: "12.50",
  stock: 4,
  unit: "unidad",
  qr_code: null,
  discount_type: null,
  discount_value: "0",
  effective_price: "12.50",
};

function sale(status: string) {
  return {
    id: "s1",
    items: [],
    payment_method: "efectivo",
    customer_name: null,
    discount_type: null,
    discount_value: "0",
    discount_source_override: null,
    totalEstimate: "25.00",
    createdAt: "2026-12-25T15:00:00.000Z",
    status,
    errorMessage: status === "rejected" ? "La tienda está cerrada. Un owner debe abrir la jornada para vender." : null,
  };
}

describe("Cobrar", () => {
  beforeEach(() => {
    Object.values(sync).forEach((mock) => mock.mockReset());
    useSession.setState({ user: { id: "u1", email: "ana@tienda.test", store_id: "store-a", store_name: "Tienda Ana", currency: "BOB", locale: "es-BO", country: "BO" } });
    usePosCart.setState({ items: [{ product: arroz, quantity: 2 }] });
    usePosOrder.setState({ order: null });
    api.request.mockReset();
  });

  it("cobrando un pedido: escribe el cliente y al final ofrece cerrarlo", async () => {
    usePosOrder.setState({ order: { id: "req-1", customerName: "María Choque" } });
    sync.queueSale.mockResolvedValue(sale("pending"));
    sync.getSale.mockResolvedValue(sale("synced"));
    api.request.mockResolvedValue({ id: "req-1", status: "closed" });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
    await render(
      <QueryClientProvider client={client}>
        <CheckoutScreen />
      </QueryClientProvider>,
    );
    expect(screen.getByDisplayValue("María Choque")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("checkout-confirm"));
    await waitFor(() => expect(screen.getByTestId("sale-done-title")).toHaveTextContent("Venta registrada"));
    expect(sync.queueSale).toHaveBeenCalledWith(expect.objectContaining({ customerName: "María Choque" }));
    // Ya cobrado: el pedido deja de estar en Vender, pero se puede cerrar desde acá.
    expect(usePosOrder.getState().order).toBeNull();
    await fireEvent.press(screen.getByTestId("sale-close-order"));
    expect(await screen.findByText("El pedido de María Choque quedó cerrado.")).toBeTruthy();
    expect(api.request).toHaveBeenCalledWith("/storefront-requests/req-1/status", { method: "PATCH", body: { status: "closed" } });
  });

  it("calcula el cambio con lo recibido y ofrece billetes de la moneda", async () => {
    await render(<CheckoutScreen />);
    expect(screen.getByTestId("checkout-total")).toHaveTextContent(/25,00/);
    await fireEvent.changeText(screen.getByTestId("checkout-received"), "50");
    expect(screen.getByTestId("checkout-change")).toHaveTextContent(/Cambio: Bs\s?25,00/);
    await fireEvent.changeText(screen.getByTestId("checkout-received"), "20");
    expect(screen.getByText(/Faltan Bs\s?5,00/)).toBeTruthy();
    expect(screen.getByTestId("checkout-confirm")).toBeDisabled();
  });

  it("registra la venta y muestra el recibo; la venta actual queda vacía", async () => {
    sync.queueSale.mockResolvedValue(sale("pending"));
    sync.getSale.mockResolvedValue(sale("synced"));
    await render(<CheckoutScreen />);
    await fireEvent.press(screen.getByTestId("pay-qr"));
    await fireEvent.press(screen.getByTestId("checkout-confirm"));
    await waitFor(() => expect(screen.getByTestId("sale-done-title")).toHaveTextContent("Venta registrada"));
    expect(sync.queueSale).toHaveBeenCalledWith(expect.objectContaining({ paymentMethod: "qr", totalEstimate: "25.00" }));
    expect(usePosCart.getState().items).toHaveLength(0);
  });

  it("sin red: dice que quedó guardada en el teléfono", async () => {
    sync.queueSale.mockResolvedValue(sale("pending"));
    sync.getSale.mockResolvedValue(sale("pending"));
    await render(<CheckoutScreen />);
    await fireEvent.press(screen.getByTestId("checkout-confirm"));
    await waitFor(() => expect(screen.getByTestId("sale-done-title")).toHaveTextContent("Venta guardada en el teléfono"));
  });

  it("rechazada por el servidor: muestra el motivo y la venta sigue para ajustarla", async () => {
    sync.queueSale.mockResolvedValue(sale("pending"));
    sync.getSale.mockResolvedValue(sale("rejected"));
    await render(<CheckoutScreen />);
    await fireEvent.press(screen.getByTestId("checkout-confirm"));
    await waitFor(() => expect(screen.getByText(/La tienda está cerrada/)).toBeTruthy());
    expect(sync.discardSale).toHaveBeenCalledWith("s1");
    expect(usePosCart.getState().items).toHaveLength(1);
  });
});
