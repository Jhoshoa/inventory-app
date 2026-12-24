import { describe, expect, it, vi } from "vitest";
import { buildExportDateTimeQuery, buildReportQueryString, buildSalesReportApiQuery, parseReportSearchParams } from "./schemas";
import { sectionHref } from "./sections";

const listBranches = vi.hoisted(() => vi.fn());
vi.mock("@/features/branches/api", () => ({ listBranches }));

import { reportBranchScope } from "./branchScope";
import type { Session } from "@/lib/auth/session";

const now = new Date("2026-05-20T12:00:00.000Z");
const owner = { role: "owner", branchesCount: 2 } as Session;
const branches = (consolidated: boolean, active = 2) => ({
  ok: true,
  data: {
    items: Array.from({ length: 3 }, (_, index) => ({ id: `b-${index}`, is_active: index < active })),
    consolidated_reports: consolidated,
  },
});

describe("reports of all branches (phase 3d)", () => {
  it("reads ?sucursal=todas and keeps it in links, the API and downloads", () => {
    const params = parseReportSearchParams({ range: "7d", sucursal: "todas" }, now);
    expect(params.all).toBe(true);
    expect(buildReportQueryString(params)).toContain("sucursal=todas");
    expect(buildSalesReportApiQuery(params)).toContain("branch=all");
    expect(buildExportDateTimeQuery(params)).toContain("branch=all");
    expect(parseReportSearchParams({ range: "7d", sucursal: "otra" }, now).all).toBeUndefined();
  });

  it("only sales and downloads keep all branches; the other sections use the session branch", () => {
    const params = parseReportSearchParams({ range: "7d", sucursal: "todas" }, now);
    expect(sectionHref("descargas", params)).toContain("sucursal=todas");
    expect(sectionHref("cierres", params)).not.toContain("sucursal");
  });

  it("is allowed only for the owner with the feature and two active branches", async () => {
    const params = parseReportSearchParams({ range: "7d", sucursal: "todas" }, now);

    listBranches.mockResolvedValue(branches(true));
    expect(await reportBranchScope(owner, params)).toMatchObject({ canSeeAll: true, params: { all: true } });

    listBranches.mockResolvedValue(branches(false));
    expect(await reportBranchScope(owner, params)).toMatchObject({ canSeeAll: false, params: { all: false } });

    listBranches.mockResolvedValue(branches(true, 1));
    expect((await reportBranchScope(owner, params)).canSeeAll).toBe(false);

    listBranches.mockClear();
    const cashier = { role: "manager", branchesCount: 2 } as Session;
    expect(await reportBranchScope(cashier, params)).toMatchObject({ canSeeAll: false, params: { all: false } });
    expect(await reportBranchScope({ ...owner, branchesCount: 1 }, params)).toMatchObject({ canSeeAll: false });
    expect(listBranches).not.toHaveBeenCalled();
  });
});
