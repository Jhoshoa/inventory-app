import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreatePromotionButton } from "./CreatePromotionDialog";

const createPromotion = vi.fn();
vi.mock("../actions", async (original) => ({
  ...(await original<typeof import("../actions")>()),
  createPromotion: (...a: unknown[]) => createPromotion(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const plans = [
  { code: "standard", name: "Estándar", monthly_price: "70.00" },
  { code: "multi_branch", name: "Multi-sucursal", monthly_price: "100.00" },
];
const stores = [
  { id: "s1", name: "Bazar Sofia", plan_code: "standard", custom_price: null, billing_exempt: false },
  { id: "s2", name: "Bazar Acuerdo", plan_code: "standard", custom_price: "60.00", billing_exempt: false },
  { id: "s3", name: "Bazar Grande", plan_code: "multi_branch", custom_price: null, billing_exempt: false },
];

function fill(price: string) {
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Verano" } });
  fireEvent.change(screen.getByLabelText("Precio de promoción (Bs al mes)"), { target: { value: price } });
  fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "Campaña" } });
}

const submit = () => screen.getAllByRole("button", { name: "Crear promoción" }).at(-1)!;

describe("CreatePromotionButton", () => {
  beforeEach(() => createPromotion.mockReset());

  it("keeps the price below the plan price and warns about special prices", () => {
    render(<CreatePromotionButton plans={plans} stores={stores} />);
    fireEvent.click(screen.getByRole("button", { name: "Crear promoción" }));
    fill("70");
    expect(submit()).toBeDisabled(); // igual al plan: no es promoción
    fill("50");
    expect(submit()).toBeEnabled();
    expect(screen.getByText(/No cambia para 1 tienda/)).toHaveTextContent("Bazar Acuerdo");
  });

  it("sends only the chosen stores of the plan", async () => {
    createPromotion.mockResolvedValue({ ok: true, data: { promotion: { id: "p1", name: "Verano" }, skipped_stores: [] } });
    render(<CreatePromotionButton plans={plans} stores={stores} />);
    fireEvent.click(screen.getByRole("button", { name: "Crear promoción" }));
    fill("50");
    fireEvent.click(screen.getByRole("button", { name: /Tiendas elegidas/ }));
    expect(submit()).toBeDisabled(); // sin tiendas elegidas
    expect(screen.queryByText("Bazar Grande")).toBeNull(); // otro plan
    fireEvent.click(screen.getByRole("checkbox", { name: /Bazar Sofia/ }));
    fireEvent.click(submit());
    await waitFor(() => expect(createPromotion).toHaveBeenCalledOnce());
    expect(createPromotion.mock.calls[0][0]).toMatchObject({ plan_code: "standard", monthly_price: "50.00", store_ids: ["s1"] });
  });
});
