import { describe, expect, it } from "vitest";
import {
  canAdjustStock,
  canCancelTransfer,
  canDeleteProduct,
  canExport,
  canManageProducts,
  canManageSettings,
  canOpenCloseStore,
  canViewCashMovements,
  canViewStoreDayReports,
  canViewSettings,
  canVoidSale,
  isOwner,
  roleText,
} from "./permissions";

describe("permissions", () => {
  it("allows owner administrative actions", () => {
    expect(isOwner("owner")).toBe(true);
    expect(canExport("owner")).toBe(true);
    expect(canVoidSale("owner")).toBe(true);
    expect(canManageSettings("owner")).toBe(true);
    expect(canViewSettings("owner")).toBe(true);
    expect(canManageProducts("owner")).toBe(true);
    expect(canAdjustStock("owner")).toBe(true);
    expect(canCancelTransfer("owner")).toBe(true);
    expect(canCancelTransfer("manager")).toBe(true);
    expect(canDeleteProduct("owner")).toBe(true);
    expect(canOpenCloseStore("owner")).toBe(true);
    expect(canViewStoreDayReports("owner")).toBe(true);
    expect(canViewCashMovements("owner")).toBe(true);
  });

  it("blocks cashier administrative actions", () => {
    expect(isOwner("cashier")).toBe(false);
    expect(canExport("cashier")).toBe(false);
    expect(canVoidSale("cashier")).toBe(false);
    expect(canManageSettings("cashier")).toBe(false);
    expect(canViewSettings("cashier")).toBe(false);
    expect(canManageProducts("cashier")).toBe(false);
    expect(canAdjustStock("cashier")).toBe(false);
    expect(canCancelTransfer("cashier")).toBe(false);
    expect(canDeleteProduct("cashier")).toBe(false);
    expect(canOpenCloseStore("cashier")).toBe(false);
    expect(canViewStoreDayReports("cashier")).toBe(false);
    expect(canViewCashMovements("cashier")).toBe(false);
  });
});

describe("canVoidThisSale", () => {
  it("follows what the API says for the person looking at the sale", async () => {
    const { canVoidThisSale } = await import("./permissions");
    // Cajero con el permiso del dueño: la API dice que esta sí (suya, día abierto).
    expect(canVoidThisSale({ status: "completed", can_void: true }, "cashier")).toBe(true);
    // Dueño, pero la API dice que no: se respeta.
    expect(canVoidThisSale({ status: "completed", can_void: false }, "owner")).toBe(false);
    // Anulada: nunca.
    expect(canVoidThisSale({ status: "voided", can_void: true }, "owner")).toBe(false);
  });

  it("without the flag (older API) only the owner", async () => {
    const { canVoidThisSale } = await import("./permissions");
    expect(canVoidThisSale({ status: "completed" }, "owner")).toBe(true);
    expect(canVoidThisSale({ status: "completed", can_void: null }, "cashier")).toBe(false);
  });

  it("lets the manager run the branch but not the business (phase 3c)", () => {
    for (const can of [canExport, canVoidSale, canAdjustStock, canOpenCloseStore, canViewStoreDayReports, canViewCashMovements]) {
      expect(can("manager")).toBe(true);
    }
    for (const can of [isOwner, canManageSettings, canViewSettings, canManageProducts, canDeleteProduct]) {
      expect(can("manager")).toBe(false);
    }
    expect([roleText("owner"), roleText("manager"), roleText("cashier"), roleText(undefined)]).toEqual([
      "Dueño",
      "Encargado",
      "Cajero",
      "Cajero",
    ]);
  });
});
