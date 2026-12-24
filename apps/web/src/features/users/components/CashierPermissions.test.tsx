import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { updateCashierPermissionsAction } from "@/features/settings/actions";
import { CashierPermissions } from "./CashierPermissions";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/settings/actions", () => ({ updateCashierPermissionsAction: vi.fn() }));
vi.mock("@/features/subscription/components/WriteAction", () => ({
  WriteAction: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe("CashierPermissions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("comes off by default and saves when the owner turns it on", async () => {
    vi.mocked(updateCashierPermissionsAction).mockResolvedValue({ ok: true, message: "Guardado" });
    render(<CashierPermissions initial={[]} />);
    const toggle = screen.getByRole("switch", { name: "Los cajeros pueden anular sus propias ventas" });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/mientras la caja del día sigue abierta/)).toBeInTheDocument();

    await userEvent.click(toggle);
    expect(updateCashierPermissionsAction).toHaveBeenCalledWith(["sales.void_own"]);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(refresh).toHaveBeenCalled();
  });

  it("turning it off saves an empty list", async () => {
    vi.mocked(updateCashierPermissionsAction).mockResolvedValue({ ok: true, message: "Guardado" });
    render(<CashierPermissions initial={["sales.void_own"]} />);
    await userEvent.click(screen.getByRole("switch", { name: "Los cajeros pueden anular sus propias ventas" }));
    expect(updateCashierPermissionsAction).toHaveBeenCalledWith([]);
  });

  it("shows receiving transfers only with Multi-sucursal, and keeps the other grant", async () => {
    vi.mocked(updateCashierPermissionsAction).mockResolvedValue({ ok: true, message: "Guardado" });
    const { rerender } = render(<CashierPermissions initial={["sales.void_own"]} />);
    expect(screen.queryByRole("switch", { name: "Los cajeros pueden recibir transferencias" })).not.toBeInTheDocument();

    rerender(<CashierPermissions initial={["sales.void_own"]} transfers />);
    await userEvent.click(screen.getByRole("switch", { name: "Los cajeros pueden recibir transferencias" }));
    expect(updateCashierPermissionsAction).toHaveBeenCalledWith(["sales.void_own", "transfers.receive"]);
  });

  it("an old grant stays visible to be turned off when the feature is gone", () => {
    render(<CashierPermissions initial={["transfers.receive"]} />);
    expect(screen.getByRole("switch", { name: "Los cajeros pueden recibir transferencias" })).toBeChecked();
  });

  it("goes back to how it was if saving fails", async () => {
    vi.mocked(updateCashierPermissionsAction).mockResolvedValue({ ok: false, message: "Permiso requerido: owner" });
    render(<CashierPermissions initial={[]} />);
    const toggle = screen.getByRole("switch");
    await userEvent.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(toast.error).toHaveBeenCalledWith("Permiso requerido: owner");
  });
});
