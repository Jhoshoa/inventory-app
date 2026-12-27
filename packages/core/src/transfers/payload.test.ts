import { describe, expect, it } from "vitest";
import {
  MAX_TRANSFER_LINES,
  MAX_TRANSFER_QUANTITY,
  addTransferLine,
  clampTransferQuantity,
  createTransferPayload,
  receiveTransferPayload,
  shortLines,
  transferActions,
  transferNote,
  updateTransferPayload,
  type TransferFormLine,
} from "./payload";

const arroz = { productId: "arroz", name: "Arroz", unit: "kg", stock: 4 };

describe("transfer payloads", () => {
  it("builds the same bodies the API expects", () => {
    const items = [{ productId: "arroz", quantity: 3 }];
    expect(createTransferPayload({ toBranchId: "centro", items, note: "  va en la tarde ", clientKey: "k-12345678" })).toEqual({
      to_branch_id: "centro",
      items: [{ product_id: "arroz", quantity: 3 }],
      note: "va en la tarde",
      client_key: "k-12345678",
    });
    expect(updateTransferPayload({ items, note: "   " })).toEqual({ items: [{ product_id: "arroz", quantity: 3 }], note: null });
    expect(receiveTransferPayload([])).toEqual({ items: [] });
    expect(receiveTransferPayload([{ productId: "arroz", quantityReceived: 2, reason: "damaged" }])).toEqual({
      items: [{ product_id: "arroz", quantity_received: 2, reason: "damaged" }],
    });
  });

  it("never sends a note longer than the API accepts", () => {
    expect(transferNote("x".repeat(250))).toHaveLength(200);
  });

  it("adds a product once and counts up when it is added again", () => {
    let lines: TransferFormLine[] = [];
    lines = addTransferLine(lines, arroz);
    lines = addTransferLine(lines, { ...arroz, stock: 6 });
    expect(lines).toEqual([{ ...arroz, stock: 6, quantity: 2 }]);
    const full = Array.from({ length: MAX_TRANSFER_LINES }, (_, i) => ({ ...arroz, productId: `p${i}`, quantity: 1 }));
    expect(addTransferLine(full, { ...arroz, productId: "otro" })).toHaveLength(MAX_TRANSFER_LINES);
  });

  it("keeps quantities between 1 and the API maximum", () => {
    expect(clampTransferQuantity(0)).toBe(1);
    expect(clampTransferQuantity(2.7)).toBe(2);
    expect(clampTransferQuantity(Number.NaN)).toBe(1);
    expect(clampTransferQuantity(MAX_TRANSFER_QUANTITY + 5)).toBe(MAX_TRANSFER_QUANTITY);
  });

  it("flags the products that ask for more than there is", () => {
    const lines = [
      { ...arroz, quantity: 5 },
      { ...arroz, productId: "leche", stock: null, quantity: 99 },
      { ...arroz, productId: "pan", quantity: 4 },
    ];
    expect(shortLines(lines).map((line) => line.productId)).toEqual(["arroz"]);
  });
});

describe("what can be done with a transfer", () => {
  const draft = { status: "draft" as const, from_branch_id: "principal", to_branch_id: "centro" };
  const all = { canSend: true, canCancel: true };

  it("the sending branch edits, sends and cancels a draft", () => {
    expect(transferActions(draft, "principal", all)).toEqual({ receive: false, send: true, edit: true, cancel: true });
    // Sin Multi-sucursal activa no se envía, pero el borrador se puede cancelar.
    expect(transferActions(draft, "principal", { canSend: false, canCancel: true })).toEqual({ receive: false, send: false, edit: false, cancel: true });
  });

  it("the destination receives what is on the way; the origin can only cancel it", () => {
    const sent = { ...draft, status: "sent" as const };
    expect(transferActions(sent, "centro", all)).toEqual({ receive: true, send: false, edit: false, cancel: false });
    expect(transferActions(sent, "principal", all)).toEqual({ receive: false, send: false, edit: false, cancel: true });
    // Un cajero en la sucursal que envía no cancela.
    expect(transferActions(sent, "principal", { canSend: false, canCancel: false }).cancel).toBe(false);
  });

  it("nothing is left to do once it was received or cancelled", () => {
    const none = { receive: false, send: false, edit: false, cancel: false };
    expect(transferActions({ ...draft, status: "received" }, "centro", all)).toEqual(none);
    expect(transferActions({ ...draft, status: "cancelled" }, "principal", all)).toEqual(none);
  });
});
