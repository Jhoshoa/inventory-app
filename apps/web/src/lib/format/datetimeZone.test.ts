import { describe, expect, it } from "vitest";
import { storeToday, greeting } from "@/features/dashboard/home";
import { closingHours } from "@/features/reports/closings";
import { businessDateKey, groupSalesByDay, saleWhen } from "@/features/sales/list";
import type { Sale } from "@/features/sales/types";
import { relativeTime } from "@/features/storefront-requests/list";
import { stepWhen } from "@/features/transfers/format";
import { lastLoginText } from "@/features/users/list";
import { formatDateTimeShort, formatTimeShort, localDateKey } from "./datetime";
import { storeFormat } from "./storeFormat";
import { BOLIVIA } from "./storeLocale";

// Plan Internacional I3: horas y "hoy" en la zona del negocio. Sin zona = La Paz (igual que antes).
// 2026-12-26 02:30 UTC = 25/12 22:30 en La Paz (UTC−4) y 25/12 23:30 en Santiago (UTC−3, verano)
// y 25/12 21:30 en Lima (UTC−5).
const LATE = "2026-12-26T02:30:00Z";
const SANTIAGO = "America/Santiago";
const LIMA = "America/Lima";

describe("horas en la zona del negocio", () => {
  it("sin zona queda en La Paz, como antes", () => {
    expect(formatTimeShort(LATE)).toBe("22:30");
    expect(formatTimeShort(LATE, "America/La_Paz")).toBe("22:30");
    expect(localDateKey(new Date(LATE))).toBe("2026-12-25");
  });

  it("cada negocio ve su hora y su día", () => {
    expect(formatTimeShort(LATE, SANTIAGO)).toBe("23:30");
    expect(formatTimeShort(LATE, LIMA)).toBe("21:30");
    // A las 03:30 UTC del 26 en Santiago ya es 00:30 del 26; en La Paz todavía 23:30 del 25.
    expect(localDateKey(new Date("2026-12-26T03:30:00Z"), SANTIAGO)).toBe("2026-12-26");
    expect(localDateKey(new Date("2026-12-26T03:30:00Z"), "America/La_Paz")).toBe("2026-12-25");
    expect(formatDateTimeShort(LATE, SANTIAGO)).toBe("25/12/26, 11:30 p. m."); // mismo patrón de siempre
  });

  it("una zona inválida no rompe: queda en La Paz", () => {
    expect(formatTimeShort(LATE, "Mars/Base")).toBe("22:30");
    expect(storeFormat({ ...BOLIVIA, timezone: "Mars/Base" }).timeZone).toBe("America/La_Paz");
  });

  it("storeFormat usa la zona del negocio", () => {
    const chile = storeFormat({ ...BOLIVIA, country: "CL", currency: "CLP", locale: "es-CL", currencyDecimals: 0, timezone: SANTIAGO });
    expect(chile.timeZone).toBe(SANTIAGO);
    expect(chile.formatTimeShort(LATE)).toBe("23:30");
    expect(chile.todayKey(new Date("2026-12-26T03:30:00Z"))).toBe("2026-12-26");
    expect(storeFormat(BOLIVIA).formatTimeShort(LATE)).toBe("22:30");
  });
});

describe("hoy, ayer y los grupos por día", () => {
  const now = new Date("2026-12-26T03:30:00Z"); // 00:30 del 26 en Santiago; 23:30 del 25 en La Paz

  it("'hoy' del Inicio y de las listas", () => {
    expect(storeToday(now, SANTIAGO)).toBe("2026-12-26");
    expect(storeToday(now)).toBe("2026-12-25");
    expect(businessDateKey(now, SANTIAGO)).toBe("2026-12-26");
  });

  it("una venta de las 23:30 en Santiago es de ayer pasada la medianoche", () => {
    expect(saleWhen(LATE, storeToday(now, SANTIAGO), SANTIAGO)).toBe("Ayer 23:30");
    expect(saleWhen(LATE, storeToday(now))).toBe("Hoy 22:30");
  });

  it("agrupa por el día del negocio", () => {
    const sale = (id: string, created_at: string) => ({ id, created_at, status: "completed", total: "1" }) as Sale;
    const sales = [sale("a", "2026-12-26T03:10:00Z"), sale("b", "2026-12-26T02:50:00Z")];
    expect(groupSalesByDay(sales, SANTIAGO).map((g) => g.date)).toEqual(["2026-12-26", "2026-12-25"]);
    expect(groupSalesByDay(sales).map((g) => g.date)).toEqual(["2026-12-25"]);
  });

  it("los demás textos de hora", () => {
    expect(closingHours({ opened_at: "2026-12-25T12:00:00Z", closed_at: LATE }, SANTIAGO)).toBe("09:00–23:30");
    expect(lastLoginText(LATE, now.getTime(), SANTIAGO)).toBe("Ayer 23:30");
    expect(relativeTime("2026-12-25T20:00:00Z", now.getTime(), SANTIAGO)).toBe("ayer 17:00");
    expect(stepWhen(LATE, now, SANTIAGO)).toBe("Ayer 23:30");
  });

  it("el saludo sigue la hora del negocio", () => {
    const noonLima = new Date("2026-12-25T17:30:00Z"); // 12:30 Lima, 13:30 La Paz
    const morningLima = new Date("2026-12-25T16:30:00Z"); // 11:30 Lima, 12:30 La Paz
    expect(greeting(morningLima, LIMA)).toBe("Buen día");
    expect(greeting(morningLima)).toBe("Buenas tardes");
    expect(greeting(noonLima, LIMA)).toBe("Buenas tardes");
  });
});
