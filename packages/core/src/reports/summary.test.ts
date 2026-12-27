import { describe, expect, it } from "vitest";
import { makeReport } from "./fixtures";
import {
  averageTicket,
  branchShares,
  buildSalesReportApiQuery,
  canCompare,
  canSeeAllBranches,
  comparisonLabel,
  datesForReportRange,
  firstDayNote,
  paymentShares,
  percentChange,
  previousRange,
  salesComparison,
  soldLabel,
} from "./summary";

// 12:00 UTC del 20/05 = 08:00 en La Paz.
const now = new Date("2026-05-20T12:00:00.000Z");

describe("report ranges", () => {
  it("builds the chips with today in the store's zone", () => {
    expect(datesForReportRange("today", now)).toEqual({ from: "2026-05-20", to: "2026-05-20" });
    expect(datesForReportRange("7d", now)).toEqual({ from: "2026-05-14", to: "2026-05-20" });
    expect(datesForReportRange("30d", now)).toEqual({ from: "2026-04-21", to: "2026-05-20" });
    expect(datesForReportRange("month", now)).toEqual({ from: "2026-05-01", to: "2026-05-20" });
    // 02:00 UTC del 21 todavía es el 20 en La Paz; en Madrid ya es el 21.
    expect(datesForReportRange("today", new Date("2026-05-21T02:00:00Z")).from).toBe("2026-05-20");
    expect(datesForReportRange("today", new Date("2026-05-21T02:00:00Z"), "Europe/Madrid").from).toBe("2026-05-21");
  });

  it("sends report dates as days, and all branches only when asked", () => {
    expect(buildSalesReportApiQuery({ from: "2026-05-01", to: "2026-05-20" })).toBe("from_date=2026-05-01&to_date=2026-05-20");
    expect(buildSalesReportApiQuery({ from: "2026-05-01", to: "2026-05-20", all: true })).toContain("branch=all");
  });
});

describe("comparison with the previous period", () => {
  it("uses the same length right before", () => {
    expect(previousRange("2026-11-04", "2026-11-10")).toEqual({ from: "2026-10-28", to: "2026-11-03" });
    expect(previousRange("2026-11-10", "2026-11-10")).toEqual({ from: "2026-11-09", to: "2026-11-09" });
    expect(comparisonLabel("2026-11-04", "2026-11-10")).toBe("vs. semana anterior");
    expect(comparisonLabel("2026-11-10", "2026-11-10")).toBe("vs. el día anterior");
    expect(comparisonLabel("2026-11-01", "2026-11-12")).toBe("vs. los 12 días anteriores");
  });

  it("rounds the change and skips it without previous sales", () => {
    expect(percentChange(8412, 7936)).toBe(6);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(50, 0)).toBeNull();
    expect(salesComparison("8412.00", "7936.00", "2026-11-04", "2026-11-10")).toEqual({ percent: 6, label: "vs. semana anterior" });
    expect(salesComparison("10", "0", "2026-11-04", "2026-11-10")).toBeNull();
  });

  it("does not compare with days before the store opened", () => {
    expect(canCompare({ first_business_date: "2026-10-01" }, "2026-11-04", "2026-11-10")).toBe(true);
    expect(canCompare({ first_business_date: "2026-11-01" }, "2026-11-04", "2026-11-10")).toBe(false);
    expect(canCompare({ first_business_date: null }, "2026-11-04", "2026-11-10")).toBe(true);
  });
});

describe("report texts and shares", () => {
  it("calculates the average ticket", () => {
    expect(averageTicket("100", 0)).toBe("0");
    expect(averageTicket("120", 3)).toBe("40.00");
  });

  it("writes the sold label like the mockup", () => {
    expect(soldLabel("2026-11-04", "2026-11-10", "2026-11-10")).toBe("Vendiste del 04 al 10/11");
    expect(soldLabel("2026-10-28", "2026-11-03", "2026-11-10")).toBe("Vendiste del 28/10 al 03/11");
    expect(soldLabel("2026-11-10", "2026-11-10", "2026-11-10")).toBe("Vendiste hoy");
    expect(soldLabel("2026-11-05", "2026-11-05", "2026-11-10")).toBe("Vendiste el 05/11");
  });

  it("notes when the API started the range at the opening day", () => {
    expect(firstDayNote("2026-11-01", "2026-11-04")).toBe("Tu tienda abrió el 04/11/2026; el reporte empieza ese día.");
    expect(firstDayNote("2026-11-04", "2026-11-04")).toBeNull();
    expect(firstDayNote("2026-11-04", null)).toBeNull();
  });

  it("sorts payment methods, drops empty ones and gives their share", () => {
    expect(paymentShares(makeReport()).map((method) => [method.payment_method, method.share])).toEqual([
      ["efectivo", 60],
      ["qr", 29],
    ]);
    expect(paymentShares(makeReport({ total_sales: "0", by_payment_method: [] }))).toEqual([]);
  });

  it("gives each branch its share in the API's order", () => {
    const branches = [
      { branch_id: "a", name: "Principal", total_sales: "300.00", sales_count: 3 },
      { branch_id: "b", name: "Centro", total_sales: "100.00", sales_count: 1 },
    ];
    expect(branchShares(branches, "400.00").map((branch) => branch.share)).toEqual([75, 25]);
  });
});

describe("all branches together (phase 3d)", () => {
  const list = (consolidated: boolean, active = 2) => ({
    consolidated_reports: consolidated,
    items: Array.from({ length: 3 }, (_, index) => ({ is_active: index < active })),
  });

  it("is only for the owner with the feature and two active branches", () => {
    expect(canSeeAllBranches("owner", list(true))).toBe(true);
    expect(canSeeAllBranches("owner", list(false))).toBe(false);
    expect(canSeeAllBranches("owner", list(true, 1))).toBe(false);
    expect(canSeeAllBranches("manager", list(true))).toBe(false);
    expect(canSeeAllBranches("owner", null)).toBe(false);
  });
});
