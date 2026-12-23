import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanItem } from "../types";
import { CreatePlanButton } from "./CreatePlanDialog";

const createPlan = vi.fn();
vi.mock("../actions", async (original) => ({ ...(await original<typeof import("../actions")>()), createPlan: (...a: unknown[]) => createPlan(...a) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn() } }));

const plan = (code: string, name: string, extra: Partial<PlanItem> = {}): PlanItem => ({
  code,
  name,
  monthly_price: "70.00",
  extra_branch_price: null,
  currency: "BOB",
  is_public: true,
  description: null,
  features: [],
  effective_from: "2026-01-01T04:00:00Z",
  created_by_email: "system",
  stores: 0,
  custom_price_stores: 0,
  plan_price_stores: 0,
  history: [],
  ...extra,
});

const plans = [
  plan("standard", "Estándar"),
  plan("multi_branch", "Multi-sucursal", { monthly_price: "100.00", extra_branch_price: "25.00", features: ["multi_branch"] }),
  plan("viejo", "Viejo", { retired_at: "2026-12-01T00:00:00Z" }),
];
const catalog = [{ key: "multi_branch", name: "Multi-sucursal" }];

describe("CreatePlanButton", () => {
  beforeEach(() => createPlan.mockReset());

  it("copies from a plan, blocks a repeated name and sends the new plan", async () => {
    createPlan.mockResolvedValue({ ok: true, data: { code: "pro", name: "Pro" } });
    render(<CreatePlanButton plans={plans} catalog={catalog} />);
    fireEvent.click(screen.getByRole("button", { name: "Crear plan" }));

    // Los retirados no se ofrecen para copiar.
    expect(screen.queryByRole("option", { name: /Viejo/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Copiar de"), { target: { value: "multi_branch" } });
    expect(screen.getByLabelText("Precio mensual (Bs)")).toHaveValue("100.00");
    expect(screen.getByRole("checkbox", { name: "Multi-sucursal" })).toBeChecked();

    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "estándar" } });
    expect(screen.getByText("Ya hay un plan con ese nombre")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Pro" } });
    fireEvent.change(screen.getByLabelText("Precio mensual (Bs)"), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "Tiendas grandes" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Crear plan" }).at(-1)!);

    await waitFor(() => expect(createPlan).toHaveBeenCalledOnce());
    expect(createPlan.mock.calls[0][0]).toMatchObject({
      name: "Pro",
      monthly_price: "150.00",
      extra_branch_price: "25.00",
      features: ["multi_branch"],
      is_public: false,
      copy_from: "multi_branch",
    });
  });
});
