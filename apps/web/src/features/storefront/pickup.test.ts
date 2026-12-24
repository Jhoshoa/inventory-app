import { describe, expect, it } from "vitest";
import { pickupCookieName, pickupOf } from "./pickup";

const principal = { id: "b-1", name: "Principal", address: null };
const centro = { id: "b-2", name: "Centro", address: "Av. Busch 120" };

describe("pickup branch (phase 3d)", () => {
  it("does nothing with one branch, as always", () => {
    expect(pickupOf({ pickup_branches: [] }, "b-1")).toBeNull();
    expect(pickupOf({}, undefined)).toBeNull();
    expect(pickupOf({ pickup_branches: [principal] }, "b-1")).toBeNull();
  });

  it("keeps the chosen branch while it is offered, else the first", () => {
    expect(pickupOf({ pickup_branches: [principal, centro] }, "b-2")?.chosen).toEqual(centro);
    expect(pickupOf({ pickup_branches: [principal, centro] }, "gone")?.chosen).toEqual(principal);
    expect(pickupOf({ pickup_branches: [principal, centro] }, undefined)?.chosen).toEqual(principal);
  });

  it("names one cookie per catalog, without odd characters", () => {
    expect(pickupCookieName("mi-tienda")).toBe("sf_pickup_mi-tienda");
    expect(pickupCookieName("a;b=c")).toBe("sf_pickup_abc");
  });
});
