import { describe, expect, it } from "vitest";
import { auditHref, parseAuditFilters } from "./auditFilters";

const STORE = "038d9444-50b5-446a-84d0-fdb5cd636ae9";

describe("Registro · filtros", () => {
  it("keeps only valid filters", () => {
    expect(
      parseAuditFilters({ store_id: STORE, actor_id: "x';drop", action: "payment.recorded", from: "2026-12-01", to: "ayer" }),
    ).toEqual({ store_id: STORE, action: "payment.recorded", from: "2026-12-01" });
    expect(parseAuditFilters({ action: "inventado" })).toEqual({});
    expect(parseAuditFilters({ from: "2026-12-10", to: "2026-12-01" })).toEqual({ from: "2026-12-10" });
  });

  it("builds links that keep the filters", () => {
    expect(auditHref({})).toBe("/plataforma/registro");
    expect(auditHref({ store_id: STORE, action: "store.blocked" }, 50)).toBe(
      `/plataforma/registro?store_id=${STORE}&action=store.blocked&offset=50`,
    );
  });
});
