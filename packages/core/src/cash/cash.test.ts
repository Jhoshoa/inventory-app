import { describe, expect, it } from "vitest";
import {
  activeMovements,
  cashDifference,
  eventLabel,
  isClosedToday,
  movementTypeLabel,
  movementWithArticle,
  timezoneLabel,
  validateCashMovementType,
  validateMoneyAmount,
  validateStoreDayNote,
  validateVoidReason,
} from "./index";

describe("reglas de la caja", () => {
  it("nombra la zona horaria", () => {
    expect(timezoneLabel("America/La_Paz")).toBe("Bolivia (La Paz)");
    expect(timezoneLabel("America/Sao_Paulo")).toBe("Sao Paulo");
    expect(timezoneLabel(undefined)).toBe("");
  });

  it("nombra los movimientos con su artículo", () => {
    expect(movementTypeLabel("withdrawal")).toBe("Retiro");
    expect(movementWithArticle("cash_in")).toBe("la entrada");
    expect(movementWithArticle("deposit")).toBe("el depósito al banco");
  });

  it("calcula lo que falta o sobra en centavos (sin errores de punto flotante)", () => {
    expect(cashDifference("150,30", "150.30")).toEqual({ cents: 0, amount: "0.00", kind: "even" });
    expect(cashDifference("140", "150.30")).toEqual({ cents: -1030, amount: "10.30", kind: "short" });
    expect(cashDifference("0,3", "0.10")).toEqual({ cents: 20, amount: "0.20", kind: "over" });
    expect(cashDifference("abc", "10.00")).toBeNull();
    expect(cashDifference("10", null)).toBeNull();
  });

  it("sin centavos (pesos chilenos)", () => {
    expect(cashDifference("12.500", "12000", 0)).toMatchObject({ kind: "over", amount: "500.00" });
  });

  it("la jornada de hoy cerrada se reabre, no se abre otra", () => {
    expect(isClosedToday({ status: "closed", id: "d1", closed_at: "2026-12-25T20:00:00Z" })).toBe(true);
    expect(isClosedToday({ status: "closed", id: null, closed_at: null })).toBe(false);
    expect(isClosedToday({ status: "open", id: "d1", closed_at: null })).toBe(false);
  });

  it("deja fuera los movimientos anulados y nombra los eventos", () => {
    expect(activeMovements([{ id: "a", voided_at: null }, { id: "b", voided_at: "x" }]).map((m) => m.id)).toEqual(["a"]);
    expect(eventLabel({ event_type: "reopen" })).toBe("Reapertura");
    expect(eventLabel({ event_type: "otro" })).toBe("otro");
  });
});

describe("validaciones de la caja", () => {
  it("montos: coma o punto, 0 solo donde se permite, requerido solo si se pide", () => {
    expect(validateMoneyAmount("30,50", "Monto", { required: true })).toBe("");
    expect(validateMoneyAmount("0", "Monto", { required: true })).toBe("Monto debe ser mayor a 0");
    expect(validateMoneyAmount("0", "Caja inicial", { allowZero: true })).toBe("");
    expect(validateMoneyAmount("", "Caja inicial", { allowZero: true })).toBe("");
    expect(validateMoneyAmount(undefined, "Monto", { required: true })).toBe("Monto es requerido");
    expect(validateMoneyAmount(42, "Monto")).toBe("Monto no es válido");
    expect(validateMoneyAmount("1,5", "Monto", { required: true, decimals: 0 })).toBe("Monto va sin centavos (ej. 1.250)");
  });

  it("nota, razón de anulación y tipo de movimiento", () => {
    expect(validateStoreDayNote("a".repeat(255))).toBe("");
    expect(validateStoreDayNote("a".repeat(256))).toBe("La nota debe tener máximo 255 caracteres");
    expect(validateStoreDayNote(null)).toBe("");
    expect(validateVoidReason(" ")).toBe("Escribe por qué anulas el movimiento");
    expect(validateCashMovementType("expense")).toBe("");
    expect(validateCashMovementType("robo")).toBe("Elige si es entrada o salida");
  });
});
