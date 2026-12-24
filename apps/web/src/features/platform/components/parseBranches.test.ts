import { describe, expect, it } from "vitest";
import { parseBranches } from "./EditPlanDialog";

describe("parseBranches", () => {
  it("accepts a cap or no cap", () => {
    expect(parseBranches("1", "5")).toEqual({ ok: true, included: 1, max: 5 });
    expect(parseBranches("1", " ")).toEqual({ ok: true, included: 1, max: null });
  });

  it("refuses a cap below the included branches and bad numbers", () => {
    expect(parseBranches("3", "2")).toMatchObject({ ok: false, message: expect.stringContaining("menor") });
    expect(parseBranches("0", "")).toMatchObject({ ok: false });
    expect(parseBranches("1", "2.5")).toMatchObject({ ok: false });
  });
});
