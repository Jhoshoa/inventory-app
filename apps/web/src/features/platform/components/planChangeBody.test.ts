import { describe, expect, it } from "vitest";
import { planChangeBody } from "./StorePlanDialog";

describe("planChangeBody", () => {
  it("sends the plan change as chosen", () => {
    expect(planChangeBody({ plan_code: "multi_branch" }, "next_period", 15)).toEqual({ plan_code: "multi_branch" });
    expect(planChangeBody({ plan_code: "multi_branch", custom_price: null }, "prorated", 15)).toEqual({
      plan_code: "multi_branch",
      custom_price: null,
      change_mode: "prorated",
    });
  });

  it("a trial only sends the plan to try and the days", () => {
    expect(planChangeBody({ plan_code: "multi_branch", billing_exempt: true }, "trial", 10)).toEqual({
      plan_code: "multi_branch",
      change_mode: "trial",
      trial_days: 10,
    });
  });

  it("without a plan change the mode does not apply", () => {
    expect(planChangeBody({ custom_price: "50.00" }, "prorated", 15)).toEqual({ custom_price: "50.00" });
  });
});
