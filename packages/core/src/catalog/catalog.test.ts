import { describe, expect, it } from "vitest";
import { categoryConflictField, nextSku, suggestSkuPrefix, validateProductCategoryForm } from "./categories";
import { DEFAULT_LABEL_SETTINGS, calculateLabelDimensions, labelSheetHtml, parseLabelSettings, type LabelItem } from "./labels";
import { locationLabel, storeLocationPayload, validateStoreLocation } from "./locations";

const ITEM: LabelItem = { name: "Leche <Pil>", code: "7771234", sku: "LAC000001", category: "Lácteos", price: "Bs. 8.50" };

describe("categorías", () => {
  it("sugiere el prefijo y arma el próximo SKU como la API", () => {
    expect(suggestSkuPrefix("Lácteos")).toBe("LAC");
    expect(nextSku({ sku_prefix: "LAC", next_sku_number: 5 })).toBe("LAC000005");
  });

  it("valida nombre y prefijo, y pone el 409 en su campo", () => {
    expect(validateProductCategoryForm({ name: " ", sku_prefix: "L C" })).toEqual({ name: "Escribe el nombre", sku_prefix: "Solo letras y números, sin espacios" });
    expect(categoryConflictField("Ya existe una categoría con ese prefijo")).toEqual({ sku_prefix: "Ya existe una categoría con ese prefijo SKU." });
  });
});

describe("lugares", () => {
  it("pide zona y no deja nivel sin estante", () => {
    expect(validateStoreLocation({ zone: "", shelf: "", level: "" })).toHaveProperty("zone");
    expect(validateStoreLocation({ zone: "Pasillo 1", shelf: "", level: "2" })).toEqual({ level: "Para poner un nivel, primero escribe el estante" });
    expect(storeLocationPayload({ zone: "Pasillo 1", shelf: "", level: "" })).toEqual({ zone: "Pasillo 1", shelf: null, level: null });
    expect(locationLabel({ zone: "Pasillo 4", shelf: "A", level: "2" })).toBe("Pasillo 4 · A · 2");
  });
});

describe("etiquetas", () => {
  it("lo guardado inválido vuelve a los valores de siempre", () => {
    expect(parseLabelSettings("{no es json")).toEqual(DEFAULT_LABEL_SETTINGS);
    expect(parseLabelSettings(JSON.stringify({ labelSize: "99x99", showSku: false }))).toMatchObject({ labelSize: DEFAULT_LABEL_SETTINGS.labelSize, showSku: false });
  });

  it("reparte las etiquetas en hojas del tamaño del papel", () => {
    const settings = { ...DEFAULT_LABEL_SETTINGS, labelSize: "70x35" as const };
    const perPage = calculateLabelDimensions(settings).labelsPerPage;
    const html = labelSheetHtml({ items: Array.from({ length: perPage + 1 }, () => ITEM), settings, qrSvgByCode: {} });
    expect(html.match(/<section class="p">/g)).toHaveLength(2);
    expect(html).toContain("@page{size:215.9mm 279.4mm;margin:0}");
    expect(html.match(/class="l"/g)).toHaveLength(perPage + 1);
  });

  it("escapa el texto, pone el QR y respeta qué se muestra", () => {
    const html = labelSheetHtml({
      items: [ITEM],
      settings: { ...DEFAULT_LABEL_SETTINGS, showSku: false, showCategory: true },
      qrSvgByCode: { "7771234": '<?xml version="1.0"?><svg id="qr"></svg>' },
    });
    expect(html).toContain("Leche &lt;Pil&gt;");
    expect(html).toContain('<svg id="qr"></svg>');
    expect(html).not.toContain("<?xml");
    expect(html).not.toContain("SKU:");
    expect(html).toContain("Lácteos");
    expect(html).toContain("Bs. 8.50");
  });
});
