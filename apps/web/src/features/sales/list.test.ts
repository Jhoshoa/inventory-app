import { describe, expect, it } from "vitest";
import { exportHref } from "./list";

// Las demás reglas de la lista se prueban en el core (packages/core/src/sales).
describe("exportHref", () => {
  it("keeps the list range", () => {
    expect(exportHref({ from_date: "2026-11-01", to_date: "2026-11-10" })).toBe(
      "/api/exports/sales?from_date=2026-11-01&to_date=2026-11-10",
    );
  });
});
