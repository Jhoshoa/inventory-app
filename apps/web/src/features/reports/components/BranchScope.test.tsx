import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BranchScopeSwitch, SalesByBranchCard } from "./BranchScope";

const params = { range: "7d" as const, from: "2026-05-14", to: "2026-05-20" };

describe("BranchScope (phase 3d)", () => {
  it("links to this branch and to all branches, marking the current one", () => {
    render(<BranchScopeSwitch path="/dashboard/reports" params={{ ...params, all: true }} branchName="Centro" />);
    const nav = screen.getByRole("navigation", { name: "Qué sucursales ver" });
    const here = within(nav).getByRole("link", { name: "Centro" });
    const all = within(nav).getByRole("link", { name: "Todas las sucursales" });
    expect(here.getAttribute("href")).not.toContain("sucursal");
    expect(all).toHaveAttribute("aria-current", "page");
    expect(all.getAttribute("href")).toContain("sucursal=todas");
  });

  it("shows what each branch sold", () => {
    render(
      <SalesByBranchCard
        total={25}
        branches={[
          { branch_id: "b-1", name: "Principal", total_sales: "10.00", sales_count: 1 },
          { branch_id: "b-2", name: "Centro", total_sales: "15.00", sales_count: 2 },
        ]}
      />,
    );
    const items = within(screen.getByRole("region", { name: "Por sucursal" })).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent(/Principal.*1 venta.*10,00/);
    expect(items[1]).toHaveTextContent(/Centro.*2 ventas.*15,00/);
  });
});
