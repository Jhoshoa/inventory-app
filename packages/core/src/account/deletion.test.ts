import { describe, expect, it } from "vitest";
import {
  DELETION_REASON_MAX,
  deletionCountdown,
  deletionDaysLeft,
  deletionImpact,
  deletionStoreEffect,
  normalizeDeletionReason,
} from "./deletion";

const NOW = new Date("2026-12-28T15:00:00Z");

describe("deletionDaysLeft", () => {
  it("cuenta días enteros hacia arriba y nunca da negativo", () => {
    expect(deletionDaysLeft("2027-01-27T15:00:00Z", NOW)).toBe(30);
    expect(deletionDaysLeft("2026-12-28T17:00:00Z", NOW)).toBe(1);
    expect(deletionDaysLeft("2026-12-27T15:00:00Z", NOW)).toBe(0);
    expect(deletionDaysLeft("no es fecha", NOW)).toBe(0);
  });
});

describe("deletionCountdown", () => {
  it("dice cuánto queda para cancelar", () => {
    expect(deletionCountdown("2027-01-27T15:00:00Z", NOW)).toBe("Quedan 30 días para cancelar");
    expect(deletionCountdown("2026-12-29T10:00:00Z", NOW)).toBe("Queda 1 día para cancelar");
    expect(deletionCountdown("2026-12-01T00:00:00Z", NOW)).toBe("El plazo para cancelar terminó");
  });
});

describe("deletionImpact", () => {
  const stores = [
    { store_id: "a", name: "Mía", role: "owner", deleted: true },
    { store_id: "b", name: "Compartida", role: "owner", deleted: false },
    { store_id: "c", name: "Donde soy cajera", role: "cashier", deleted: false },
  ];

  it("separa lo que se borra de lo que solo se deja", () => {
    const { deleted, left } = deletionImpact(stores);
    expect(deleted.map((s) => s.name)).toEqual(["Mía"]);
    expect(left.map((s) => s.name)).toEqual(["Compartida", "Donde soy cajera"]);
  });

  it("explica cada caso", () => {
    expect(deletionStoreEffect(stores[0])).toMatch(/Se borra/);
    expect(deletionStoreEffect(stores[1])).toMatch(/otra dueña/);
    expect(deletionStoreEffect(stores[2])).toMatch(/las ventas quedan/);
  });
});

describe("normalizeDeletionReason", () => {
  it("limpia espacios y corta al máximo", () => {
    expect(normalizeDeletionReason("  Cierro   el negocio ")).toBe("Cierro el negocio");
    expect(normalizeDeletionReason("   ")).toBeNull();
    expect(normalizeDeletionReason("x".repeat(600))).toHaveLength(DELETION_REASON_MAX);
  });
});
