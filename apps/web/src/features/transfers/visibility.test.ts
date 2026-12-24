import { describe, expect, it } from "vitest";
import { asksTransfers, showsTransfers } from "./visibility";

describe("transfers in the shell", () => {
  it("a store with one branch does not ask (the stores of always make no extra call)", () => {
    expect(asksTransfers("owner", 1)).toBe(false);
    expect(asksTransfers("owner", 2)).toBe(true);
    expect(asksTransfers("manager", 1)).toBe(true);
    expect(asksTransfers("cashier", 1)).toBe(true);
  });

  it("shows the menu with the feature, or while something is on the way", () => {
    const none = { incoming: 0, outgoing: 0, drafts: 0, can_send: false };
    expect(showsTransfers({ transfers: null })).toBe(false);
    expect(showsTransfers({ transfers: none })).toBe(false);
    expect(showsTransfers({ transfers: { ...none, can_send: true } })).toBe(true);
    expect(showsTransfers({ transfers: { ...none, incoming: 1 } })).toBe(true);
  });
});
