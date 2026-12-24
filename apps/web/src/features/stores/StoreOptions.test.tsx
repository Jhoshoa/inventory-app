import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FULL_ACCESS } from "@/features/subscription/access";
import { MorePage } from "@/components/layout/MorePage";
import type { Session } from "@/lib/auth/session";

const switchStore = vi.fn(async (_id: string) => ({ ok: true as const }));
const unsentBeforeSwitch = vi.fn(async () => ({ pending: 0, conflicts: 0 }));
vi.mock("./switchStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./switchStore")>();
  return {
    ...actual,
    loadStoreOptions: vi.fn(async () => [
      { store_id: "store-1", store_name: "Tienda Local", role: "owner", last_used_at: null, unavailable_reason: null },
      { store_id: "store-2", store_name: "Bodega Centro", role: "cashier", last_used_at: null, unavailable_reason: null },
      {
        store_id: "store-3",
        store_name: "Kiosco",
        role: "owner",
        last_used_at: null,
        unavailable_reason: "Tu cuenta ha sido suspendida. Contacta a soporte.",
      },
    ]),
    switchStore: (id: string) => switchStore(id),
    unsentBeforeSwitch: () => unsentBeforeSwitch(),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

const session: Session = {
  userId: "user-1",
  email: "rosa@example.com",
  storeId: "store-1",
  branchId: null,
  branchName: null,
  branchesCount: 1,
  branchIsPrimary: true,
  storesCount: 3,
  storeName: "Tienda Local",
  fullName: "Rosa Quispe",
  role: "owner",
  trialExpiresAt: null,
  daysUntilTrialEnds: null,
  subscriptionStatus: null,
  accessStatus: null,
};
const status = { access: FULL_ACCESS, pendingOrders: 0, cash: null };

async function openSheet() {
  render(<MorePage session={session} status={status} />);
  fireEvent.click(screen.getByRole("button", { name: /Cambiar de tienda/ }));
  return screen.findByRole("button", { name: /Bodega Centro/ });
}

describe("Cambiar de tienda (Fase 2)", () => {
  beforeEach(() => {
    switchStore.mockClear();
    unsentBeforeSwitch.mockReset();
    unsentBeforeSwitch.mockResolvedValue({ pending: 0, conflicts: 0 });
  });
  afterEach(() => vi.clearAllMocks());

  it("con una sola tienda no hay nada que cambiar", () => {
    render(<MorePage session={{ ...session, storesCount: 1 }} status={status} />);
    expect(screen.queryByRole("button", { name: /Cambiar de tienda/ })).not.toBeInTheDocument();
  });

  it("lista las otras tiendas; la bloqueada no se puede elegir", async () => {
    const other = await openSheet();
    expect(other).toHaveTextContent("Cajero");
    expect(screen.getByRole("button", { name: /Kiosco/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Kiosco/ })).toHaveTextContent("suspendida");
    // La actual aparece una vez (marcada), no como opción.
    expect(screen.queryByRole("button", { name: /^TL Tienda Local/ })).not.toBeInTheDocument();
  });

  it("cambia directo si no queda nada sin enviar", async () => {
    fireEvent.click(await openSheet());
    await waitFor(() => expect(switchStore).toHaveBeenCalledWith("store-2"));
  });

  it("avisa de las ventas sin enviar y cambia solo si la persona confirma", async () => {
    unsentBeforeSwitch.mockResolvedValue({ pending: 2, conflicts: 0 });
    fireEvent.click(await openSheet());
    expect(await screen.findByRole("alert")).toHaveTextContent("Tienes 2 ventas sin enviar en Tienda Local");
    expect(switchStore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cambiar a Bodega Centro" }));
    await waitFor(() => expect(switchStore).toHaveBeenCalledWith("store-2"));
  });

  it("quedarse cancela el cambio", async () => {
    unsentBeforeSwitch.mockResolvedValue({ pending: 0, conflicts: 1 });
    fireEvent.click(await openSheet());
    fireEvent.click(await screen.findByRole("button", { name: "Quedarme aquí" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(switchStore).not.toHaveBeenCalled();
  });

  it("muestra por qué no se pudo cambiar", async () => {
    switchStore.mockResolvedValueOnce({ ok: false, message: "Ya no tienes acceso a esa tienda" } as never);
    fireEvent.click(await openSheet());
    expect(await screen.findByText("Ya no tienes acceso a esa tienda")).toBeInTheDocument();
  });
});
