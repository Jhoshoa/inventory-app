import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTransferAction, sendTransferAction } from "../actions";
import { TransferForm, shortLines } from "./TransferForm";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../actions", () => ({
  createTransferAction: vi.fn(),
  updateTransferAction: vi.fn(),
  sendTransferAction: vi.fn(),
}));

const draft = { id: "t1", code: "T-0001", to_branch_name: "Centro" };

describe("TransferForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ items: [{ id: "coca", name: "Coca Cola 2l", stock: 2, unit: null }] }), { status: 200 }),
      ),
    );
  });

  it("a product with less stock than asked turns red and does not send", async () => {
    render(<TransferForm originName="Miraflores" destinations={[{ id: "centro", name: "Centro" }]} />);
    await userEvent.type(screen.getByLabelText("Buscar o escanear producto"), "coca");
    await userEvent.click(await screen.findByRole("button", { name: /Coca Cola 2l/ }));
    const more = screen.getByRole("button", { name: /Aumentar cantidad/ });
    await userEvent.click(more);
    await userEvent.click(more);

    expect(screen.getByText("Hay 2 en Miraflores: pides 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Corrige 1 producto" })).toBeDisabled();
  });

  it("creates the draft with one key and sends it", async () => {
    vi.mocked(createTransferAction).mockResolvedValue({ ok: true, transfer: draft as never });
    vi.mocked(sendTransferAction).mockResolvedValue({ ok: true, transfer: draft as never });
    render(<TransferForm originName="Miraflores" destinations={[{ id: "centro", name: "Centro" }]} />);
    await userEvent.type(screen.getByLabelText("Buscar o escanear producto"), "coca");
    await userEvent.click(await screen.findByRole("button", { name: /Coca Cola 2l/ }));
    await userEvent.click(screen.getByRole("button", { name: "Enviar" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard/products/transferencias/t1"));
    const call = vi.mocked(createTransferAction).mock.calls[0][0];
    expect(call).toMatchObject({ toBranchId: "centro", items: [{ productId: "coca", quantity: 1 }] });
    expect(call.clientKey.length).toBeGreaterThanOrEqual(8);
    expect(sendTransferAction).toHaveBeenCalledWith("t1");
  });

  it("if sending fails the draft stays saved and says so", async () => {
    vi.mocked(createTransferAction).mockResolvedValue({ ok: true, transfer: draft as never });
    vi.mocked(sendTransferAction).mockResolvedValue({ ok: false, message: "No alcanza el stock." });
    render(<TransferForm originName="Miraflores" destinations={[{ id: "centro", name: "Centro" }]} />);
    await userEvent.type(screen.getByLabelText("Buscar o escanear producto"), "coca");
    await userEvent.click(await screen.findByRole("button", { name: /Coca Cola 2l/ }));
    await userEvent.click(screen.getByRole("button", { name: "Enviar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("No alcanza el stock. El borrador T-0001 quedó guardado.");
    expect(push).not.toHaveBeenCalled();
  });

  it("asks for a destination and a product", async () => {
    render(<TransferForm originName="Miraflores" destinations={[{ id: "a", name: "A" }, { id: "b", name: "B" }]} />);
    await userEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Elige a qué sucursal va.");
    expect(createTransferAction).not.toHaveBeenCalled();
  });

  it("shortLines ignores lines whose stock is unknown", () => {
    expect(
      shortLines([
        { productId: "a", name: "A", unit: null, stock: null, quantity: 9 },
        { productId: "b", name: "B", unit: null, stock: 1, quantity: 2 },
      ]).map((line) => line.productId),
    ).toEqual(["b"]);
  });
});
