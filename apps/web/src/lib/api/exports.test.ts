import { describe, expect, it } from "vitest";
import { buildExportBackendUrl, placeHeaders } from "./exports";

describe("buildExportBackendUrl", () => {
  it("forwards query params to the backend export endpoint", () => {
    const url = buildExportBackendUrl(
      "http://localhost:3010/api/exports/sales?from=2026-05-01&to=2026-05-20",
      "sales.csv",
    );

    expect(url.toString()).toBe(
      "http://localhost:8001/api/v1/exports/sales.csv?from=2026-05-01&to=2026-05-20",
    );
  });

  it("builds cash movement export urls", () => {
    const url = buildExportBackendUrl(
      "http://localhost:3010/api/exports/cash-movements?from=2026-05-01&to=2026-05-20&type=expense",
      "cash-movements.csv",
    );

    expect(url.toString()).toBe(
      "http://localhost:8001/api/v1/exports/cash-movements.csv?from=2026-05-01&to=2026-05-20&type=expense",
    );
  });
});

describe("placeHeaders", () => {
  const cookie = (user: Record<string, unknown>) => Buffer.from(JSON.stringify(user)).toString("base64url");
  const store = "9b3376ca-ec8a-414b-a3e9-0b41053d38d2";
  const branch = "42eee65f-c587-4a0a-b7a0-c277d16c55ff";

  it("sends the store and branch chosen on this device (phase 3d)", () => {
    expect(placeHeaders(cookie({ store_id: store, branch_id: branch }))).toEqual({ "x-store-id": store, "x-branch-id": branch });
  });

  it("sends nothing without a session", () => {
    expect(placeHeaders(undefined)).toEqual({});
  });
});
