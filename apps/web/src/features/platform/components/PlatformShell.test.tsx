import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformMe } from "../types";
import { isPlatformItemActive, PlatformShell } from "./PlatformShell";

let pathname = "/plataforma/tiendas/abc";

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));

const admin: PlatformMe = {
  id: "u1",
  email: "admin@example.com",
  full_name: "Ana Admin",
  role: "admin",
  permissions: ["platform.stores.read", "platform.audit.read", "platform.payments.record"],
};

function renderShell(me: PlatformMe = admin, openRequests: number | null = 3) {
  return render(
    <PlatformShell me={me} storeName="Tienda Local" storeRoleText="Dueño" openRequests={openRequests}>
      <p>Contenido</p>
    </PlatformShell>,
  );
}

describe("PlatformShell", () => {
  beforeEach(() => {
    pathname = "/plataforma/tiendas/abc";
  });

  it("shows the PLATAFORMA tag and a way back to my store", () => {
    renderShell();
    expect(screen.getByText("PLATAFORMA")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Volver a mi tienda/ })).toHaveAttribute("href", "/dashboard");
    expect(screen.getByRole("link", { name: /Volver a Tienda Local/ })).toHaveAttribute("href", "/dashboard");
  });

  it("has its own menu without Vender or Caja, and marks the current section", () => {
    renderShell();
    const sidebar = within(document.querySelector<HTMLElement>('[data-nav="platform-sidebar"]')!);
    expect(sidebar.getByRole("link", { name: "Tiendas" })).toHaveAttribute("aria-current", "page");
    expect(sidebar.getByRole("link", { name: "Resumen" })).not.toHaveAttribute("aria-current");
    expect(sidebar.getByRole("link", { name: /Por cobrar/ })).toHaveTextContent("3");
    expect(sidebar.queryByRole("link", { name: /Vender|Caja/ })).not.toBeInTheDocument();

    const tabs = within(document.querySelector<HTMLElement>('[data-nav="platform-tabs"]')!);
    expect(tabs.getAllByRole("link").map((link) => link.textContent?.replace(/\d+ por cobrar/, "").replace(/\d/g, ""))).toEqual([
      "Resumen",
      "Tiendas",
      "Por cobrar",
      "Más",
    ]);
  });

  it("hides Registro from roles without the audit permission", () => {
    renderShell({ ...admin, role: "billing", permissions: ["platform.stores.read", "platform.payments.record"] });
    const sidebar = within(document.querySelector<HTMLElement>('[data-nav="platform-sidebar"]')!);
    expect(sidebar.queryByRole("link", { name: "Registro" })).not.toBeInTheDocument();
    expect(screen.getAllByText("Cobros").length).toBeGreaterThan(0);
  });

  it("only exact match for Resumen", () => {
    expect(isPlatformItemActive("/plataforma", "/plataforma")).toBe(true);
    expect(isPlatformItemActive("/plataforma/tiendas", "/plataforma")).toBe(false);
    expect(isPlatformItemActive("/plataforma/tiendas/1", "/plataforma/tiendas")).toBe(true);
  });
});
