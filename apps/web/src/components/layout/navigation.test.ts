import { describe, expect, it } from "vitest";
import {
  activeMobileTab,
  isNavItemActive,
  moreNavItems,
  moreParentFor,
  shouldShowMobileTabBar,
  usesNarrowSidebar,
  visibleNavItems,
} from "./navigation";

describe("navigation", () => {
  it("owner and cashier see the same items except Configuración", () => {
    expect(visibleNavItems("owner").map((item) => item.label)).toEqual([
      "Inicio",
      "Vender",
      "Caja",
      "Productos",
      "Ventas",
      "Pedidos",
      "Reportes",
      "Configuración",
    ]);
    expect(visibleNavItems("cashier").map((item) => item.label)).not.toContain("Configuración");
    expect(moreNavItems("owner").map((item) => item.label)).toEqual(["Caja", "Pedidos", "Reportes", "Configuración"]);
    expect(moreNavItems("cashier").map((item) => item.label)).toEqual(["Caja", "Pedidos", "Reportes"]);
  });

  it("Transferencias shows only when the store has it, under Productos in the menu and in Más", () => {
    expect(visibleNavItems("owner", { transfers: true }).map((item) => item.label)).toEqual([
      "Inicio",
      "Vender",
      "Caja",
      "Productos",
      "Transferencias",
      "Ventas",
      "Pedidos",
      "Reportes",
      "Configuración",
    ]);
    expect(moreNavItems("cashier", { transfers: true }).map((item) => item.label)).toEqual([
      "Caja",
      "Transferencias",
      "Pedidos",
      "Reportes",
    ]);
    // Solo una entrada marcada.
    expect(isNavItemActive("/dashboard/products/transferencias/abc", "/dashboard/products")).toBe(false);
    expect(isNavItemActive("/dashboard/products/transferencias/abc", "/dashboard/products/transferencias")).toBe(true);
    expect(isNavItemActive("/dashboard/products/abc", "/dashboard/products")).toBe(true);
  });

  it.each([
    ["/dashboard/products/transferencias", "mas"],
    ["/dashboard/products/transferencias/abc", "mas"],
    ["/dashboard", "inicio"],
    ["/dashboard/products", "productos"],
    ["/dashboard/products/abc/edit", "productos"],
    ["/dashboard/pos", "vender"],
    ["/dashboard/sales", "ventas"],
    ["/dashboard/sales/abc", "ventas"],
    ["/dashboard/mas", "mas"],
    ["/dashboard/caja", "mas"],
    ["/dashboard/solicitudes", "mas"],
    ["/dashboard/reports/store-days", "mas"],
    ["/dashboard/settings/catalogo", "mas"],
  ])("%s marks %s in the bottom bar", (pathname, tab) => {
    expect(activeMobileTab(pathname)).toBe(tab);
  });

  it("pages opened from Más show the way back to Más", () => {
    expect(moreParentFor("/dashboard/solicitudes")).toEqual({ href: "/dashboard/mas", label: "Más" });
    expect(moreParentFor("/dashboard/mas")).toBeNull();
    expect(moreParentFor("/dashboard/products")).toBeNull();
  });

  it("hides the bottom bar only where the page has its own fixed bar", () => {
    expect(shouldShowMobileTabBar("/dashboard/sales/abc/print")).toBe(false);
    // Detalle de venta: barra fija Recibo · WhatsApp · Imprimir · Anular (Fase 5).
    expect(shouldShowMobileTabBar("/dashboard/sales/abc")).toBe(false);
    expect(shouldShowMobileTabBar("/dashboard/sales")).toBe(true);
    expect(shouldShowMobileTabBar("/dashboard/products/new")).toBe(false);
    expect(shouldShowMobileTabBar("/dashboard/products/p-1/edit")).toBe(false);
    expect(shouldShowMobileTabBar("/dashboard/products/p-1")).toBe(true);
    expect(shouldShowMobileTabBar("/dashboard/products/categorias")).toBe(true);
    expect(shouldShowMobileTabBar("/dashboard/products/labels")).toBe(false);
    expect(shouldShowMobileTabBar("/dashboard/pos")).toBe(false);
    expect(shouldShowMobileTabBar("/dashboard")).toBe(true);
  });

  it("uses the narrow sidebar in Vender", () => {
    expect(usesNarrowSidebar("/dashboard/pos")).toBe(true);
    expect(usesNarrowSidebar("/dashboard/products")).toBe(false);
  });
});
