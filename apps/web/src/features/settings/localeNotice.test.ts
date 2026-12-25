import { describe, expect, it } from "vitest";
import { localeNotice } from "./localeNotice";
import type { StoreLocaleSettings } from "./types";

const settings = (over: Partial<StoreLocaleSettings> = {}): StoreLocaleSettings => ({
  country: "BO",
  currency: "BOB",
  locale: "es-BO",
  timezone: "America/La_Paz",
  currency_locked: false,
  timezone_locked: false,
  countries: [{ code: "BO", name: "Bolivia", currency: "BOB", currencies: ["BOB", "USD"], locale: "es-BO", timezones: ["America/La_Paz"], phone_prefix: "591", tax_id_label: "NIT" }],
  currencies: [],
  ...over,
});

describe("localeNotice", () => {
  it("avisa mientras la moneda se puede cambiar", () => {
    expect(localeNotice(settings())).toEqual({ countryName: "Bolivia", currency: "BOB", zone: "Bolivia (La Paz)" });
  });

  it("no avisa cuando la moneda ya quedó fija (las tiendas que ya abrieron caja)", () => {
    expect(localeNotice(settings({ currency_locked: true }))).toBeNull();
  });

  it("sin datos (no es el dueño o falló la API) no avisa", () => {
    expect(localeNotice(null)).toBeNull();
    expect(localeNotice(undefined)).toBeNull();
  });
});
