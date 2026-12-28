import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FULL_ACCESS } from "@/features/subscription/access";
import type { Session } from "@/lib/auth/session";
import { AppShell } from "./AppShell";
import type { ShellStatus } from "./shellStatus";

let pathname = "/dashboard/products/categorias";
const push = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push }),
}));

vi.mock("./ConnectionStrip", () => ({
  ConnectionStrip: () => null,
}));

const ownerSession: Session = {
  userId: "user-1",
  email: "owner@example.com",
  storeId: "store-1",
  branchId: null,
  branchName: null,
  branchesCount: 1,
  branchIsPrimary: true,
  storesCount: 1,
  storeName: "Mi tienda",
  fullName: "Rosa Quispe",
  role: "owner",
  trialExpiresAt: null,
  daysUntilTrialEnds: 9,
  subscriptionStatus: "trial",
  accessStatus: null,
};
const cashierSession: Session = { ...ownerSession, role: "cashier", email: "cashier@example.com", fullName: null };
const status: ShellStatus = {
  access: FULL_ACCESS,
  pendingOrders: 2,
  cash: { isOpen: true, openedAt: "2026-11-11T12:02:00Z", expectedCash: "862.00" },
};

function nav(name: "sidebar" | "rail" | "tabs" | "sidebar-block") {
  const element =
    name === "sidebar-block"
      ? document.querySelector<HTMLElement>('aside[aria-label="Menú"]')
      : document.querySelector<HTMLElement>(`[data-nav="${name}"]`);
  if (!element) throw new Error(`nav ${name} not rendered`);
  return within(element);
}

function renderShell(session: Session = ownerSession, shellStatus: ShellStatus = status) {
  return render(
    <AppShell session={session} status={shellStatus}>
      <p>Content</p>
    </AppShell>,
  );
}

describe("AppShell", () => {
  beforeEach(() => {
    pathname = "/dashboard/products/categorias";
    push.mockReset();
  });

  it("says when the branch is in read-only, and only then", () => {
    const centro: Session = { ...ownerSession, branchId: "b-2", branchName: "Centro", branchesCount: 2, branchIsPrimary: false };
    const summary = { incoming: 0, outgoing: 0, drafts: 0, can_send: false };
    renderShell(centro, { ...status, transfers: { ...summary, branch_read_only: true } });
    expect(screen.getByText(/Centro está en solo lectura/)).toBeInTheDocument();
    cleanup();
    renderShell(centro, { ...status, transfers: { ...summary, can_send: true, branch_read_only: false } });
    expect(screen.queryByText(/solo lectura/)).not.toBeInTheDocument();
  });

  it("uses the new names in order in the sidebar", () => {
    renderShell();

    const links = nav("sidebar").getAllByRole("link");
    expect(links.map((link) => link.textContent?.replace(/\d+ sin responder$/, ""))).toEqual([
      "Inicio",
      "Vender",
      "Caja",
      "Productos",
      "Ventas",
      "Pedidos",
      "Reportes",
      "Configuración",
    ]);
    expect(nav("sidebar").getByRole("link", { name: "Caja" })).toHaveAttribute("href", "/dashboard/caja");
    expect(nav("sidebar").getByRole("link", { name: "Configuración" })).toHaveAttribute("href", "/dashboard/settings");
  });

  it("hides Configuración for the cashier everywhere", () => {
    renderShell(cashierSession);

    expect(nav("sidebar").queryByRole("link", { name: "Configuración" })).not.toBeInTheDocument();
    expect(nav("rail").queryByRole("link", { name: "Configuración" })).not.toBeInTheDocument();
    expect(nav("sidebar").getByRole("link", { name: "Productos" })).toHaveAttribute("href", "/dashboard/products");
  });

  it("marks the parent item active for child routes", () => {
    renderShell();

    expect(nav("sidebar").getByRole("link", { name: "Productos" })).toHaveAttribute("aria-current", "page");
    expect(nav("sidebar").getByRole("link", { name: "Inicio" })).not.toHaveAttribute("aria-current");
    expect(nav("tabs").getByRole("link", { name: "Productos" })).toHaveAttribute("aria-current", "page");
  });

  it("shows pending orders on Pedidos and on Más", () => {
    renderShell();

    expect(nav("sidebar").getByRole("link", { name: /Pedidos/ })).toHaveTextContent("2");
    expect(nav("tabs").getByRole("link", { name: /Más/ })).toHaveTextContent("2");
  });

  it("shows the cash card with the expected cash only to the owner", () => {
    const { unmount } = renderShell();
    expect(screen.getByText("Caja abierta")).toBeInTheDocument();
    expect(screen.getByText(/Efectivo esperado/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Cerrar caja" })).toHaveAttribute("href", "/dashboard/caja");
    unmount();

    renderShell(cashierSession);
    expect(screen.getByText("Caja abierta")).toBeInTheDocument();
    expect(screen.queryByText(/Efectivo esperado/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Cerrar caja" })).not.toBeInTheDocument();
  });

  it("shows the store and plan in the sidebar", () => {
    renderShell();

    expect(screen.getByText("Mi tienda")).toBeInTheDocument();
    expect(screen.getByText("Plan Prueba · 9 días")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Nueva venta/ })).toHaveAttribute("href", "/dashboard/pos");
  });

  it("works without shell data when the API does not answer", () => {
    renderShell(ownerSession, { access: FULL_ACCESS, pendingOrders: null, cash: null });

    expect(screen.queryByText("Caja abierta")).not.toBeInTheDocument();
    expect(nav("tabs").getByRole("link", { name: "Más" })).toBeInTheDocument();
  });

  it("only platform staff get the space switcher, with the platform panel in it", () => {
    renderShell();
    expect(screen.queryByRole("button", { name: /Mi tienda/ })).not.toBeInTheDocument();
    cleanup();

    renderShell(ownerSession, { ...status, platform: { role: "admin", openRequests: 3 } });
    fireEvent.click(nav("sidebar-block").getByRole("button", { name: /Mi tienda/ }));

    const sheet = screen.getByRole("dialog", { name: "Cambiar de espacio" });
    expect(within(sheet).getByText("Mis negocios")).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: /Panel de plataforma/ })).toHaveAttribute("href", "/plataforma");
    expect(within(sheet).getByText("Administrador · 3 por cobrar")).toBeInTheDocument();
  });

  it("the trial/grace notice uses the fresh status from the API, not the login cookie", () => {
    // La cookie dice "prueba, 9 días"; la API dice que ya está vencida con 4 días de gracia.
    renderShell(ownerSession, {
      ...status,
      subscription: { status: "past_due", daysUntilTrialEnds: null, graceDaysRemaining: 4, billingExempt: false },
    });
    expect(screen.getByText("Tu suscripción está vencida. Quedan 4 días de gracia.")).toBeInTheDocument();
  });

  it("an exempt store sees no notice even if the login cookie says past due", () => {
    renderShell({ ...ownerSession, subscriptionStatus: "past_due", daysUntilTrialEnds: null }, {
      ...status,
      subscription: { status: "past_due", daysUntilTrialEnds: null, graceDaysRemaining: 2, billingExempt: true },
    });
    expect(screen.queryByText(/suscripción está vencida/)).not.toBeInTheDocument();
  });

  it("without the API answer it falls back to the session, never showing null days", () => {
    renderShell({ ...ownerSession, subscriptionStatus: "past_due", daysUntilTrialEnds: null }, { ...status, subscription: null });
    expect(screen.getByText("Tu suscripción está vencida. Renueva tu plan para no perder acceso.")).toBeInTheDocument();
    expect(screen.queryByText(/null/)).not.toBeInTheDocument();
  });

  it("goes to Vender with F2", () => {
    pathname = "/dashboard";
    renderShell();

    fireEvent.keyDown(window, { key: "F2" });
    expect(push).toHaveBeenCalledWith("/dashboard/pos");
  });

  it("does not render the tab bar on the receipt print page", () => {
    pathname = "/dashboard/sales/sale-1/print";
    renderShell();

    expect(document.querySelector('[data-nav="tabs"]')).toBeNull();
  });

  describe("modo consulta", () => {
    const readOnly = { level: "read_only" as const, canPay: true, readOnlySince: "2026-12-16T12:00:00Z", reason: "payment_overdue" };

    it("shows the fixed banner with Pagar ahora for the owner and hides the trial banner", () => {
      renderShell(ownerSession, { ...status, access: readOnly });

      const banner = screen.getByTestId("subscription-banner");
      expect(banner).toHaveTextContent("Modo consulta: no puedes vender ni editar.");
      expect(within(banner).getByRole("link", { name: "Pagar ahora" })).toHaveAttribute(
        "href",
        "/dashboard/settings/billing",
      );
      expect(screen.queryByText(/periodo de prueba termina/)).not.toBeInTheDocument();
    });

    it("the cashier is asked to tell the owner, with no pay button", () => {
      renderShell(cashierSession, { ...status, access: { ...readOnly, canPay: false } });

      const banner = screen.getByTestId("subscription-banner");
      expect(banner).toHaveTextContent("pídele al dueño que renueve el plan");
      expect(within(banner).queryByRole("link")).not.toBeInTheDocument();
    });

    it("no banner with full access", () => {
      renderShell();
      expect(screen.queryByTestId("subscription-banner")).not.toBeInTheDocument();
    });
  });
});
