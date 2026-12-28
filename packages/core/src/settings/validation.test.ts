import { describe, expect, it } from "vitest";
import { DEFAULT_STOREFRONT_SETTINGS } from "./storefront";
import { validateDiscountPolicyForm, validateStoreForm, validateStorefrontForm } from "./validation";

const storefront = {
  enabled: true,
  slug: "kiosco-ana",
  colorPrimary: "#2563EB",
  colorSecondary: "",
  description: "",
  whatsapp: "",
  paymentInstructions: "",
  settings: DEFAULT_STOREFRONT_SETTINGS,
};

describe("datos de la tienda", () => {
  it("pide el nombre y revisa largos y teléfono", () => {
    expect(validateStoreForm({ name: " ", address: "", phone: "" }).name).toMatch(/requerido/);
    expect(validateStoreForm({ name: "x".repeat(101), address: "", phone: "" }).name).toMatch(/100/);
    expect(validateStoreForm({ name: "Kiosco", address: "a".repeat(256), phone: "" }).address).toMatch(/255/);
    expect(validateStoreForm({ name: "Kiosco", address: "", phone: "" })).toEqual({});
  });
});

describe("vitrina", () => {
  it("encendida pide el link, y el link tiene la forma que acepta el backend", () => {
    expect(validateStorefrontForm({ ...storefront, slug: "" }).slug).toMatch(/link/);
    expect(validateStorefrontForm({ ...storefront, slug: "-mal" }).slug).toMatch(/minúsculas/);
    expect(validateStorefrontForm({ ...storefront, enabled: false, slug: "" })).toEqual({});
    expect(validateStorefrontForm(storefront)).toEqual({});
  });

  it("revisa colores, anuncio, Maps, destacados y horario", () => {
    expect(validateStorefrontForm({ ...storefront, colorPrimary: "azul" }).colorPrimary).toBeTruthy();
    const settings = {
      ...DEFAULT_STOREFRONT_SETTINGS,
      announcement_enabled: true,
      maps_url: "https://example.com",
      featured_product_ids: Array.from({ length: 11 }, (_, i) => `p${i}`),
      hours: [{ is_open: true, opens_at: "08:00", closes_at: "08:00" }, ...Array.from({ length: 6 }, () => ({ is_open: false, opens_at: null, closes_at: null }))],
    };
    const errors = validateStorefrontForm({ ...storefront, settings });
    expect(Object.keys(errors).sort()).toEqual(["announcementText", "featured", "hours.0", "mapsUrl"]);
  });
});

describe("descuentos", () => {
  it("un descuento encendido necesita un tope mayor a 0, en el formato de la moneda", () => {
    const base = { allowPercentageDiscount: true, maxPercentageDiscount: "0", allowManualDiscount: false, maxManualDiscountAmount: "", allowCashierDiscountOverride: false };
    expect(validateDiscountPolicyForm(base).maxPercentageDiscount).toMatch(/mayor a 0/);
    expect(validateDiscountPolicyForm({ ...base, maxPercentageDiscount: "120" }).maxPercentageDiscount).toMatch(/0 y 100/);
    expect(validateDiscountPolicyForm({ ...base, maxPercentageDiscount: "12,5" })).toEqual({});
    expect(validateDiscountPolicyForm({ ...base, allowPercentageDiscount: false, allowManualDiscount: true, maxManualDiscountAmount: "abc" }, 0).maxManualDiscountAmount).toMatch(/5\.000/);
  });
});
