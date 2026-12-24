import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FULL_ACCESS } from "@/features/subscription/access";
import { MorePage } from "@/components/layout/MorePage";
import { StoreStrip } from "@/components/layout/StoreStrip";
import type { Session } from "@/lib/auth/session";

const switchStore = vi.fn<(store: string, branch?: string) => Promise<{ ok: true }>>(async () => ({ ok: true as const }));
const unsentBeforeSwitch = vi.fn(async () => ({ pending: 0, conflicts: 0 }));
vi.mock("@/features/stores/switchStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/stores/switchStore")>();
  return {
    ...actual,
    switchStore: (store: string, branch?: string) => switchStore(store, branch),
    unsentBeforeSwitch: () => unsentBeforeSwitch(),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

const branches = {
  items: [
    { id: "b-1", name: "Principal", is_primary: true, is_active: true, address: null, phone: null, created_at: "", today: null },
    { id: "b-2", name: "Centro", is_primary: false, is_active: true, address: "Av. Busch 120", phone: null, created_at: "", today: null },
    { id: "b-3", name: "Vieja", is_primary: false, is_active: false, address: null, phone: null, created_at: "", today: null },
  ],
  multi_branch: { active: true, limit: 3 },
  can_manage: true,
};

const session: Session = {
  userId: "user-1",
  email: "rosa@example.com",
  storeId: "store-1",
  branchId: "b-1",
  branchName: "Principal",
  branchesCount: 2,
  branchIsPrimary: true,
  storesCount: 1,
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
  fireEvent.click(screen.getByRole("button", { name: /Cambiar de sucursal/ }));
  return screen.findByRole("button", { name: /Centro/ });
}

describe("Cambiar de sucursal (Fase 3b)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(branches), { status: 200 })));
    switchStore.mockClear();
    unsentBeforeSwitch.mockReset();
    unsentBeforeSwitch.mockResolvedValue({ pending: 0, conflicts: 0 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("con una sucursal y una tienda no hay nada que cambiar", () => {
    render(<MorePage session={{ ...session, branchesCount: 1 }} status={status} />);
    expect(screen.queryByRole("button", { name: /Cambiar de/ })).not.toBeInTheDocument();
  });

  it("dice dónde está la persona: tienda y sucursal", () => {
    render(<StoreStrip session={session} />);
    expect(screen.getByRole("button", { name: /Estás en Tienda Local · Principal/ })).toBeInTheDocument();
  });

  it("lista las sucursales activas y marca la actual", async () => {
    const centro = await openSheet();
    expect(centro).toHaveTextContent("Av. Busch 120");
    expect(screen.getByRole("button", { name: /Principal.*Estás aquí/ })).toHaveAttribute("aria-current", "true");
    expect(screen.queryByRole("button", { name: /Vieja/ })).not.toBeInTheDocument();
  });

  it("cambia a la sucursal elegida en la misma tienda", async () => {
    fireEvent.click(await openSheet());
    await waitFor(() => expect(switchStore).toHaveBeenCalledWith("store-1", "b-2"));
  });

  it("tocar la actual no hace nada", async () => {
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: /Principal.*Estás aquí/ }));
    expect(unsentBeforeSwitch).not.toHaveBeenCalled();
    expect(switchStore).not.toHaveBeenCalled();
  });

  it("avisa de las ventas sin enviar de esta sucursal antes de cambiar", async () => {
    unsentBeforeSwitch.mockResolvedValue({ pending: 1, conflicts: 0 });
    fireEvent.click(await openSheet());
    expect(await screen.findByRole("alert")).toHaveTextContent("Tienes 1 venta sin enviar en Tienda Local · Principal");
    expect(switchStore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cambiar a Centro" }));
    await waitFor(() => expect(switchStore).toHaveBeenCalledWith("store-1", "b-2"));
  });
});
