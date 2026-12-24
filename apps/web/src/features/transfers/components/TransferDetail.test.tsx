import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { receiveTransferAction, sendTransferAction } from "../actions";
import type { Transfer } from "../types";
import { TransferDetail } from "./TransferDetail";
import { IncomingTransfers } from "@/features/dashboard/components/HomeOverview";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../actions", () => ({
  receiveTransferAction: vi.fn(),
  sendTransferAction: vi.fn(),
  cancelTransferAction: vi.fn(),
}));

const sent: Transfer = {
  id: "t1",
  code: "T-0007",
  number: 7,
  status: "sent",
  from_branch_id: "miraflores",
  from_branch_name: "Miraflores",
  to_branch_id: "centro",
  to_branch_name: "Centro",
  note: "va en la camioneta",
  products: 2,
  units: 22,
  missing: 0,
  created_at: "2026-12-24T14:05:00Z",
  created: { name: "Juan", at: "2026-12-24T14:05:00Z" },
  sent: { name: "Juan", at: "2026-12-24T14:12:00Z" },
  received: null,
  cancelled: null,
  items: [
    { product_id: "arroz", product_name: "Arroz 1kg", sku: null, unit: null, quantity: 10, quantity_received: null, difference_reason: null, batches: [] },
    {
      product_id: "leche",
      product_name: "Leche 1l",
      sku: null,
      unit: null,
      quantity: 12,
      quantity_received: null,
      difference_reason: null,
      batches: [{ expires_on: "2026-12-30", quantity: 12 }],
    },
  ],
};

describe("TransferDetail", () => {
  beforeEach(() => vi.clearAllMocks());

  it("the destination receives everything with one tap", async () => {
    vi.mocked(receiveTransferAction).mockResolvedValue({ ok: true, transfer: { ...sent, status: "received" } });
    render(<TransferDetail transfer={sent} branchId="centro" canSend={false} canCancel={false} />);

    expect(screen.getByText("Por recibir")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Confirmar recepción" }));
    expect(receiveTransferAction).toHaveBeenCalledWith("t1", []);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("less received asks why before confirming", async () => {
    vi.mocked(receiveTransferAction).mockResolvedValue({ ok: true, transfer: { ...sent, status: "received", missing: 1 } });
    render(<TransferDetail transfer={sent} branchId="centro" canSend={false} canCancel={false} />);

    const decrease = screen.getAllByRole("button", { name: "Disminuir cantidad" });
    await userEvent.click(decrease[1]);
    expect(screen.getByText("Falta 1 Leche 1l")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Di por qué faltó" })).toBeDisabled();

    await userEvent.click(screen.getByLabelText("Llegó dañado"));
    await userEvent.click(screen.getByRole("button", { name: "Confirmar recepción" }));
    expect(receiveTransferAction).toHaveBeenCalledWith("t1", [
      { productId: "arroz", quantityReceived: 10, reason: null },
      { productId: "leche", quantityReceived: 11, reason: "damaged" },
    ]);
  });

  it("the origin sees the lots and can cancel, but not receive", () => {
    render(<TransferDetail transfer={sent} branchId="miraflores" canSend canCancel />);
    expect(screen.getByText("En camino")).toBeInTheDocument();
    expect(screen.getByText(/12 vence/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirmar recepción" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar transferencia" })).toBeInTheDocument();
  });

  it("a draft is sent from the origin; a cashier never gets send or cancel", async () => {
    vi.mocked(sendTransferAction).mockResolvedValue({ ok: true, transfer: sent });
    const draft = { ...sent, status: "draft" as const, sent: null };
    const { rerender } = render(<TransferDetail transfer={draft} branchId="miraflores" canSend canCancel />);
    await userEvent.click(screen.getByRole("button", { name: "Enviar 22 u." }));
    expect(sendTransferAction).toHaveBeenCalledWith("t1");

    rerender(<TransferDetail transfer={draft} branchId="miraflores" canSend={false} canCancel={false} />);
    expect(screen.queryByRole("button", { name: /Enviar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar transferencia" })).not.toBeInTheDocument();
  });

  it("a received transfer shows what was missing and why", () => {
    const received: Transfer = {
      ...sent,
      status: "received",
      missing: 1,
      received: { name: "Ana", at: "2026-12-24T15:00:00Z" },
      items: sent.items!.map((item) =>
        item.product_id === "leche" ? { ...item, quantity_received: 11, difference_reason: "damaged" } : { ...item, quantity_received: item.quantity },
      ),
    };
    render(<TransferDetail transfer={received} branchId="centro" canSend={false} canCancel={false} />);
    expect(screen.getByText("Con diferencia")).toBeInTheDocument();
    expect(screen.getByText("Llegaron 11 de 12 · Llegó dañado")).toBeInTheDocument();
  });
});

describe("Inicio notice", () => {
  it("says how many are on the way and links to them", () => {
    render(<IncomingTransfers count={2} />);
    expect(screen.getByRole("link", { name: /Tienes 2 transferencias por recibir/ })).toHaveAttribute(
      "href",
      "/dashboard/products/transferencias",
    );
  });
});
