import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadBranchStockAction } from "../actions";
import { StockLoadForm } from "./StockLoadForm";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../actions", () => ({ loadBranchStockAction: vi.fn() }));

const good = { line: 2, code: "ARR-1", quantity: 10, product_id: "p1", product_name: "Arroz", current: 3, error: null };
const check = { rows: [good], errors: 0, units: 10, applied: false, load_key: "key-1", already_applied: false, repeat: null };
const rows = [{ line: 2, code: "ARR-1", quantity: 10 }];

function csv(text: string) {
  return new File([text], "stock.csv", { type: "text/csv" });
}

describe("StockLoadForm", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reviews first and loads only after the tap", async () => {
    vi.mocked(loadBranchStockAction)
      .mockResolvedValueOnce({ ok: true, ...check })
      .mockResolvedValueOnce({ ok: true, ...check, applied: true });
    render(<StockLoadForm branchName="Centro" />);
    await userEvent.upload(screen.getByLabelText("Archivo CSV"), csv("codigo,cantidad\nARR-1,10\n"));

    expect(await screen.findByText("3 → 13")).toBeInTheDocument();
    expect(loadBranchStockAction).toHaveBeenLastCalledWith([{ line: 2, code: "ARR-1", quantity: 10 }], false);
    await userEvent.click(screen.getByRole("button", { name: "Sumar 10 u. a Centro" }));
    expect(loadBranchStockAction).toHaveBeenLastCalledWith(rows, true, { loadKey: "key-1", confirmRepeat: false });
    await waitFor(() => expect(screen.getByText("Listo: se sumaron 10 u.")).toBeInTheDocument());
    expect(refresh).toHaveBeenCalled();
  });

  it("with one error there is no load button", async () => {
    vi.mocked(loadBranchStockAction).mockResolvedValue({
      ok: true,
      rows: [good, { ...good, line: 3, code: "NOPE", product_id: null, product_name: null, current: null, error: "No hay un producto con este código." }],
      errors: 1,
      units: 10,
      applied: false,
      load_key: null,
      already_applied: false,
      repeat: null,
    });
    render(<StockLoadForm branchName="Centro" />);
    await userEvent.upload(screen.getByLabelText("Archivo CSV"), csv("ARR-1,10\nNOPE,1\n"));

    expect(await screen.findByText("1 fila tiene error · no se carga nada")).toBeInTheDocument();
    expect(screen.getByText("NOPE: No hay un producto con este código.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sumar/ })).not.toBeInTheDocument();
  });

  it("an empty file never reaches the API", async () => {
    render(<StockLoadForm branchName="Centro" />);
    await userEvent.upload(screen.getByLabelText("Archivo CSV"), csv("codigo,cantidad\n"));
    expect(await screen.findByRole("alert")).toHaveTextContent("no tiene filas");
    expect(loadBranchStockAction).not.toHaveBeenCalled();
  });

  it("after a cut, Reintentar sends the same key and never adds twice", async () => {
    vi.mocked(loadBranchStockAction)
      .mockResolvedValueOnce({ ok: true, ...check })
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ ok: true, ...check, rows: [{ ...good, current: 13 }], already_applied: true });
    render(<StockLoadForm branchName="Centro" />);
    await userEvent.upload(screen.getByLabelText("Archivo CSV"), csv("codigo,cantidad\nARR-1,10\n"));
    await userEvent.click(await screen.findByRole("button", { name: "Sumar 10 u. a Centro" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("no se suma dos veces");
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(loadBranchStockAction).toHaveBeenLastCalledWith(rows, true, { loadKey: "key-1", confirmRepeat: false });
    expect(await screen.findByText("Ya estaba cargado: 10 u. (no se sumó otra vez)")).toBeInTheDocument();
    expect(screen.getByText("ahora 13")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sumar|Reintentar/ })).not.toBeInTheDocument();
  });

  it("the same file again shows when it was loaded and asks before adding", async () => {
    const repeat = { loaded_at: "2026-12-24T14:15:00Z", units: 10 };
    vi.mocked(loadBranchStockAction)
      .mockResolvedValueOnce({ ok: true, ...check, repeat })
      .mockResolvedValueOnce({ ok: true, ...check, repeat, applied: true });
    render(<StockLoadForm branchName="Centro" />);
    await userEvent.upload(screen.getByLabelText("Archivo CSV"), csv("codigo,cantidad\nARR-1,10\n"));

    const warning = await screen.findByRole("status");
    expect(warning).toHaveTextContent("Este archivo ya se cargó en Centro");
    expect(warning).toHaveTextContent("10:15");
    expect(screen.queryByRole("button", { name: "Sumar 10 u. a Centro" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sí, sumar otra vez 10 u." }));
    expect(loadBranchStockAction).toHaveBeenLastCalledWith(rows, true, { loadKey: "key-1", confirmRepeat: true });
    expect(await screen.findByText("Listo: se sumaron 10 u.")).toBeInTheDocument();
  });
});
