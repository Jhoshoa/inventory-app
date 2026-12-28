import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyDeletion } from "@inventory/core/account";
import { AccountDeletionSection } from "./AccountDeletionSection";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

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
    source: "web",
    reason: null,
    status: "pending",
    cancelled_at: null,
    decided_at: null,
    decision_note: null,
  },
};

beforeEach(() => {
  refresh.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("AccountDeletionSection", () => {
  it("shows what is deleted and needs the checkbox before asking", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(PENDING), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<AccountDeletionSection initial={NONE} canExport />);

    fireEvent.click(screen.getByRole("button", { name: "Borrar mi cuenta" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Bodega Mía");
    expect(dialog).toHaveTextContent("Se borra con sus productos, ventas y caja");
    expect(dialog).toHaveTextContent("las ventas quedan en la tienda");
    expect(screen.getByRole("link", { name: "Descargas" })).toHaveAttribute("href", "/dashboard/reports/descargas");

    const ask = screen.getByRole("button", { name: "Pedir el borrado" });
    expect(ask).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Por qué te vas/), { target: { value: "  Cierro  " } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(ask);

    await waitFor(() => expect(screen.getByRole("button", { name: "Cancelar el borrado" })).toBeInTheDocument());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ source: "web", reason: "Cierro" });
    expect(refresh).toHaveBeenCalled();
  });

  it("while pending shows the date and lets you cancel", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(NONE), { status: 200 })));
    render(<AccountDeletionSection initial={PENDING} canExport />);

    expect(screen.getByRole("status")).toHaveTextContent("Pediste borrar tu cuenta");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar el borrado" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Borrar mi cuenta" })).toBeInTheDocument());
    expect(toastMock.success).toHaveBeenCalled();
  });

  it("shows why a previous request was rejected", () => {
    render(
      <AccountDeletionSection
        initial={{ ...NONE, last: { ...PENDING.request!, status: "rejected", decision_note: "Tiene un cobro en revisión" } }}
        canExport={false}
      />,
    );
    expect(screen.getByText(/Tiene un cobro en revisión/)).toBeInTheDocument();
  });
});
