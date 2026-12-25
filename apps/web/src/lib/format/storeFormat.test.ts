import { describe, expect, it } from "vitest";
import { formatCurrency as bolivianFormat } from "./currency";
import { formatDateTimeShort, formatTimeShort } from "./datetime";
import { parseStoreMoney, storeFormat } from "./storeFormat";
import { BOLIVIA, type StoreLocale } from "./storeLocale";

const chile: StoreLocale = { ...BOLIVIA, country: "CL", currency: "CLP", locale: "es-CL", timezone: "America/Santiago", currencyDecimals: 0, phonePrefix: "56", taxIdLabel: "RUT" };
const peru: StoreLocale = { ...BOLIVIA, country: "PE", currency: "PEN", locale: "es-PE", timezone: "America/Lima", phonePrefix: "51", taxIdLabel: "RUC" };
const brasil: StoreLocale = { ...BOLIVIA, country: "BR", currency: "BRL", locale: "pt-BR", timezone: "America/Sao_Paulo", phonePrefix: "55", taxIdLabel: "CNPJ" };
const SPACES = /[\s\u00a0\u202f]/g;
const plain = (text: string) => text.replace(SPACES, " ");

describe("storeFormat con Bolivia es idéntico a lo de siempre", () => {
  const bo = storeFormat(BOLIVIA);
  it.each([0, 1250, 33.5, "14.00", "abc", -2.5])("monto %s", (value) => {
    expect(bo.formatCurrency(value)).toBe(bolivianFormat(value));
  });
  it("horas y fechas", () => {
    const iso = "2026-12-25T12:02:00Z";
    expect(bo.formatTimeShort(iso)).toBe(formatTimeShort(iso));
    expect(bo.formatDateTimeShort(iso)).toBe(formatDateTimeShort(iso));
    expect(storeFormat(null)).toBe(bo);
  });
});

describe("otras monedas", () => {
  it("CLP sin centavos, PEN y BRL con los suyos", () => {
    expect(plain(storeFormat(chile).formatCurrency(1250))).toBe("$1.250");
    expect(plain(storeFormat(chile).formatCurrency("33.60"))).toBe("$34");
    expect(plain(storeFormat(peru).formatCurrency(1250))).toBe("S/ 1,250.00");
    expect(plain(storeFormat(brasil).formatCurrency(1250))).toBe("R$ 1.250,00");
  });

  it("partes del monto para armar etiquetas y el recibo", () => {
    expect(storeFormat(BOLIVIA).currencyParts(1250)).toEqual({ symbol: "Bs", amount: "1.250,00", symbolFirst: true });
    expect(storeFormat(chile).currencyParts(1250)).toEqual({ symbol: "$", amount: "1.250", symbolFirst: true });
    expect(storeFormat(chile).currencySymbol).toBe("$");
    expect(storeFormat(BOLIVIA).moneyPlaceholder).toBe("0,00");
    expect(storeFormat(chile).moneyPlaceholder).toBe("0");
  });

  it("la hora es la del negocio", () => {
    const iso = "2026-12-25T12:02:00Z";
    expect(storeFormat(BOLIVIA).formatTimeShort(iso)).toBe("08:02");
    expect(storeFormat(chile).formatTimeShort(iso)).toBe("09:02");
    expect(storeFormat(peru).formatTimeShort(iso)).toBe("07:02");
  });

  it("un locale o una moneda rotos caen en Bolivia", () => {
    expect(storeFormat({ ...BOLIVIA, currency: "ZZZZ" }).formatCurrency(1)).toBe(bolivianFormat(1));
  });
});

describe("parseStoreMoney", () => {
  it("con centavos: como siempre", () => {
    expect(parseStoreMoney("30,50", 2)).toEqual({ ok: true, value: "30.50" });
    expect(parseStoreMoney("1.234,50", 2)).toEqual({ ok: false, reason: "format" });
  });

  it.each([
    ["1250", "1250"],
    ["1.250", "1250"],
    ["1,250", "1250"],
    ["12.500.000", "12500000"],
    ["007", "7"],
  ])("sin centavos acepta %s", (input, expected) => {
    expect(parseStoreMoney(input, 0)).toEqual({ ok: true, value: expected });
  });

  it("sin centavos rechaza centavos y formatos mezclados", () => {
    expect(parseStoreMoney("1250,5", 0)).toEqual({ ok: false, reason: "decimals" });
    expect(parseStoreMoney("12,50", 0)).toEqual({ ok: false, reason: "decimals" });
    expect(parseStoreMoney("1.250,00", 0)).toEqual({ ok: false, reason: "format" });
    expect(parseStoreMoney("", 0)).toEqual({ ok: false, reason: "empty" });
    expect(parseStoreMoney("12345678901", 0)).toEqual({ ok: false, reason: "too_long" });
  });
});
