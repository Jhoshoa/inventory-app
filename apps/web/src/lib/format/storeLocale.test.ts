import { describe, expect, it } from "vitest";
import { BOLIVIA, storeLocaleFrom } from "./storeLocale";

describe("storeLocaleFrom", () => {
  it("una sesión de antes (sin los campos) queda en Bolivia", () => {
    expect(storeLocaleFrom({ id: "u", email: "e" })).toEqual(BOLIVIA);
    expect(storeLocaleFrom(null)).toEqual(BOLIVIA);
  });

  it("toma la moneda y el formato del negocio", () => {
    expect(
      storeLocaleFrom({
        country: "CL",
        currency: "CLP",
        locale: "es-CL",
        timezone: "America/Santiago",
        currency_decimals: 0,
        phone_prefix: "56",
        tax_id_label: "RUT",
      }),
    ).toEqual({
      country: "CL",
      currency: "CLP",
      locale: "es-CL",
      timezone: "America/Santiago",
      currencyDecimals: 0,
      phonePrefix: "56",
      taxIdLabel: "RUT",
    });
  });

  it("lo que no sirve vuelve a Bolivia campo por campo (nunca rompe el formato)", () => {
    const result = storeLocaleFrom({ country: "chile", currency: "Bs", locale: "not a locale!!", currency_decimals: 9, phone_prefix: "+56" });
    expect(result).toEqual(BOLIVIA);
  });
});
