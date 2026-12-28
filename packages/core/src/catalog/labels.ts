// Etiquetas de productos: tamaños, cuántas entran por hoja y la hoja para imprimir (web y móvil).

export { labelPrice } from "../format/labelPrice";

export type LabelPageSize = "Letter" | "A4";
export type LabelSizePreset = "20x10" | "30x20" | "40x25" | "50x30" | "60x40" | "70x35";

export interface ProductLabelSettings {
  pageSize: LabelPageSize;
  labelSize: LabelSizePreset;
  marginMm: string;
  gapMm: string;
  showName: boolean;
  showCode: boolean;
  showSku: boolean;
  showCategory: boolean;
  showPrice: boolean;
}

export interface LabelDimensions {
  pageWidthMm: number;
  pageHeightMm: number;
  labelWidthMm: number;
  labelHeightMm: number;
  marginMm: number;
  gapMm: number;
  paddingMm: number;
  qrSizeMm: number;
  columns: number;
  rows: number;
  labelsPerPage: number;
}

export const DEFAULT_LABEL_SETTINGS: ProductLabelSettings = {
  pageSize: "Letter",
  labelSize: "20x10",
  marginMm: "8",
  gapMm: "3",
  showName: true,
  showCode: true,
  showSku: true,
  showCategory: false,
  showPrice: true,
};

export const PAGE_SIZE_OPTIONS: Record<LabelPageSize, { label: string; widthMm: number; heightMm: number }> = {
  Letter: { label: "Carta (21,59 × 27,94 cm)", widthMm: 215.9, heightMm: 279.4 },
  A4: { label: "A4 (21 × 29,7 cm)", widthMm: 210, heightMm: 297 },
};

export const LABEL_SIZE_OPTIONS: Record<LabelSizePreset, { label: string; widthMm: number; heightMm: number }> = {
  "20x10": { label: "20 × 10 mm", widthMm: 20, heightMm: 10 },
  "30x20": { label: "30 × 20 mm", widthMm: 30, heightMm: 20 },
  "40x25": { label: "40 × 25 mm", widthMm: 40, heightMm: 25 },
  "50x30": { label: "50 × 30 mm", widthMm: 50, heightMm: 30 },
  "60x40": { label: "60 × 40 mm", widthMm: 60, heightMm: 40 },
  "70x35": { label: "70 × 35 mm", widthMm: 70, heightMm: 35 },
};

export function calculateLabelDimensions(settings: ProductLabelSettings): LabelDimensions {
  const page = PAGE_SIZE_OPTIONS[settings.pageSize];
  const label = LABEL_SIZE_OPTIONS[settings.labelSize];
  const marginMm = parseMillimeterValue(settings.marginMm, DEFAULT_LABEL_SETTINGS.marginMm);
  const gapMm = parseMillimeterValue(settings.gapMm, DEFAULT_LABEL_SETTINGS.gapMm);
  const paddingMm = label.heightMm <= 10 ? 0.8 : 1;
  const printableWidth = Math.max(page.widthMm - marginMm * 2, 0);
  const printableHeight = Math.max(page.heightMm - marginMm * 2, 0);
  const columns = Math.max(Math.floor((printableWidth + gapMm) / (label.widthMm + gapMm)), 0);
  const rows = Math.max(Math.floor((printableHeight + gapMm) / (label.heightMm + gapMm)), 0);
  const qrSizeMm = roundMm(Math.max(8, Math.min(label.heightMm - paddingMm * 2, label.widthMm * 0.48)));

  return {
    pageWidthMm: page.widthMm,
    pageHeightMm: page.heightMm,
    labelWidthMm: label.widthMm,
    labelHeightMm: label.heightMm,
    marginMm,
    gapMm,
    paddingMm,
    qrSizeMm,
    columns,
    rows,
    labelsPerPage: columns * rows,
  };
}

/** Cantidad por producto (tablero P05) y tope total para que la hoja no se vuelva inmanejable. */
export const MAX_LABELS_PER_PRODUCT = 100;
export const MAX_LABELS_TOTAL = 500;
export const MAX_MARGIN_MM = 30;

/** Margen en mm: vacío = 8; número de 0 a 30 (coma o punto). */
export function validateMargin(value: string) {
  const text = value.trim();
  if (!text) return null;
  const parsed = Number(text.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_MARGIN_MM) return `Un número de 0 a ${MAX_MARGIN_MM} mm`;
  return null;
}

/** Hojas que ocupan `total` etiquetas (0 si no entra ninguna por hoja). */
export function sheetCount(total: number, perPage: number) {
  if (total <= 0 || perPage <= 0) return 0;
  return Math.ceil(total / perPage);
}

function parseMillimeterValue(value: string, fallback: string) {
  const parsed = Number(value.trim().replace(",", "."));
  if (!Number.isFinite(parsed)) return Number(fallback);
  return roundMm(parsed);
}

function roundMm(value: number) {
  return Math.round(value * 100) / 100;
}

/** Lo guardado (JSON del navegador o del teléfono) con los valores de siempre donde falte o no valga. */
export function parseLabelSettings(raw: string | null | undefined): ProductLabelSettings {
  if (!raw) return DEFAULT_LABEL_SETTINGS;
  try {
    const parsed = JSON.parse(raw) as Partial<ProductLabelSettings>;
    return {
      ...DEFAULT_LABEL_SETTINGS,
      ...parsed,
      pageSize: parsed.pageSize && parsed.pageSize in PAGE_SIZE_OPTIONS ? parsed.pageSize : DEFAULT_LABEL_SETTINGS.pageSize,
      labelSize: parsed.labelSize && parsed.labelSize in LABEL_SIZE_OPTIONS ? parsed.labelSize : DEFAULT_LABEL_SETTINGS.labelSize,
    };
  } catch {
    return DEFAULT_LABEL_SETTINGS;
  }
}

/** Lo que va en una etiqueta (el móvil lo arma del catálogo del teléfono). */
export interface LabelItem {
  name: string;
  code: string;
  sku: string | null;
  category: string | null;
  price: string;
}

/**
 * Hojas de etiquetas en HTML para imprimir o guardar como PDF (móvil, expo-print): cada hoja es
 * del tamaño del papel, con las etiquetas en su lugar en mm, igual que la hoja SVG de la web.
 * `qrSvgByCode` trae el SVG del QR de cada código; sin código, la etiqueta va sin QR.
 */
export function labelSheetHtml({
  items,
  settings,
  qrSvgByCode,
}: {
  items: LabelItem[];
  settings: ProductLabelSettings;
  qrSvgByCode: Record<string, string>;
}): string {
  const d = calculateLabelDimensions(settings);
  const perPage = Math.max(d.labelsPerPage, 1);
  const columns = Math.max(d.columns, 1);
  const compact = d.labelHeightMm <= 10;
  const font = compact ? 1.25 : 2.1;
  const small = compact ? 1.05 : 1.7;
  const pages: string[] = [];
  for (let start = 0; start < items.length; start += perPage) {
    const labels = items
      .slice(start, start + perPage)
      .map((item, index) => {
        const x = d.marginMm + (index % columns) * (d.labelWidthMm + d.gapMm);
        const y = d.marginMm + Math.floor(index / columns) * (d.labelHeightMm + d.gapMm);
        const qr = qrSvgByCode[item.code.trim()] ?? "";
        const lines: string[] = [];
        if (settings.showName) lines.push(`<div class="b" style="font-size:${font}mm">${escapeHtml(item.name)}</div>`);
        if (settings.showCode && item.code.trim()) lines.push(`<div style="font-size:${small}mm">Cod: ${escapeHtml(item.code.trim())}</div>`);
        if (settings.showSku && item.sku) lines.push(`<div style="font-size:${small}mm">SKU: ${escapeHtml(item.sku)}</div>`);
        if (settings.showCategory && item.category) lines.push(`<div style="font-size:${small}mm">${escapeHtml(item.category)}</div>`);
        if (settings.showPrice) lines.push(`<div class="b" style="font-size:${font}mm">${escapeHtml(item.price)}</div>`);
        const qrBox = qr ? `<div class="qr" style="width:${d.qrSizeMm}mm;height:${d.qrSizeMm}mm">${stripXmlHeader(qr)}</div>` : "";
        return `<div class="l" style="left:${x}mm;top:${y}mm;width:${d.labelWidthMm}mm;height:${d.labelHeightMm}mm;padding:${d.paddingMm}mm">${qrBox}<div class="t">${lines.join("")}</div></div>`;
      })
      .join("");
    pages.push(`<section class="p">${labels}</section>`);
  }
  const style = [
    `@page{size:${d.pageWidthMm}mm ${d.pageHeightMm}mm;margin:0}`,
    "*{box-sizing:border-box;margin:0}",
    "body{font-family:Arial,sans-serif;color:#000}",
    `.p{position:relative;width:${d.pageWidthMm}mm;height:${d.pageHeightMm}mm;overflow:hidden;page-break-after:always}`,
    ".p:last-child{page-break-after:auto}",
    ".l{position:absolute;display:flex;gap:1mm;overflow:hidden;border:0.15mm solid #cbd5e1;background:#fff}",
    ".qr{flex:none}.qr svg{width:100%;height:100%}",
    ".t{min-width:0;overflow:hidden;line-height:1.15}.t div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".b{font-weight:700}",
  ].join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${style}</style></head><body>${pages.join("")}</body></html>`;
}

function stripXmlHeader(svg: string) {
  return svg.replace(/<\?xml[^>]*>/, "");
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
