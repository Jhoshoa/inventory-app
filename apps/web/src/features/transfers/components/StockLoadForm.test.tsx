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

function csv(text: string) {
  return new File([text], "stock.csv", { type: "text/csv" });
}

describe("StockLoadForm", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reviews first and loads only after the tap", async () => {
    vi.mocked(loadBranchStockAction)
      .mockResolvedValueOnce({ ok: true, rows: [good], errors: 0, units: 10, applied: false })
      .mockResolvedValueOnce({ ok: true, rows: [good], errors: 0, units: 10, applied: true });
    render(<StockLoadForm branchName="Centro" />);
    await userEvent.upload(screen.getByLabelText("Archivo CSV"), csv("codigo,cantidad\nARR-1,10\n"));

    expect(await screen.findByText("3 → 13")).toBeInTheDocument();
    expect(loadBranchStockAction).toHaveBeenLastCalledWith([{ line: 2, code: "ARR-1", quantity: 10 }], false);
    await userEvent.click(screen.getByRole("button", { name: "Sumar 10 u. a Centro" }));
    expect(loadBranchStockAction).toHaveBeenLastCalledWith([{ line: 2, code: "ARR-1", quantity: 10 }], true);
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
});
