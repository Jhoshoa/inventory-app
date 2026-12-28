import { describe, expect, it } from "vitest";
import { formatCurrency } from "../format/currency";
import { branchTodayText, branchUsageText, canAddBranch } from "./branches";
import { showsBranches, type Branch, type BranchList } from "./branches";

const branch = (over: Partial<Branch> = {}): Branch => ({
  id: "b1",
  name: "Principal",
  is_primary: true,
  is_active: true,
  address: null,
  phone: null,
  created_at: "2026-12-01T00:00:00Z",
  today: { day_open: false, sales_total: "0", sales_count: 0, people: 0 },
  ...over,
});
const list = (items: Branch[], active = true, limit: number | null = 3, can_manage = true): BranchList => ({
  items,
  multi_branch: { active, limit },
  can_manage,
});

describe("sucursales en Configuración", () => {
  it("la sección solo se ve con la función o con más de una", () => {
    expect(showsBranches(null)).toBe(false);
    expect(showsBranches(list([branch()], false))).toBe(false);
    expect(showsBranches(list([branch()], true))).toBe(true);
    // Sin la función (p. ej. venció la prueba) pero ya con dos: se siguen viendo.
    expect(showsBranches(list([branch(), branch({ id: "b2", is_primary: false })], false))).toBe(true);
  });

  it("cuenta las activas contra el límite", () => {
    const two = [branch(), branch({ id: "b2", is_primary: false }), branch({ id: "b3", is_primary: false, is_active: false })];
    expect(branchUsageText(list(two))).toBe("2 de 3 sucursales");
    expect(branchUsageText(list(two, true, null))).toBe("2 sucursales activas");
    expect(canAddBranch(list(two))).toBe(true);
    expect(canAddBranch(list(two, true, 2))).toBe(false);
    expect(canAddBranch(list(two, false))).toBe(false);
    expect(canAddBranch(list(two, true, null, false))).toBe(false);
  });

  it("dice cómo va hoy cada sucursal", () => {
    expect(branchTodayText(branch({ today: { day_open: true, sales_total: "1240.5", sales_count: 8, people: 3 } }), formatCurrency)).toMatch(
      /^Caja abierta · Bs\s?1\.?240,50 hoy · 3 personas$/,
    );
    expect(branchTodayText(branch({ today: { day_open: false, sales_total: "0", sales_count: 0, people: 1 } }), formatCurrency)).toBe(
      "Caja cerrada · 1 persona",
    );
    expect(branchTodayText(branch({ is_active: false }), formatCurrency)).toBe("Desactivada");
  });
});
