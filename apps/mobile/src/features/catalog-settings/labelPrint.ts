import { calculateLabelDimensions, labelSheetHtml, parseLabelSettings, type LabelItem, type ProductLabelSettings } from "@inventory/core/catalog/labels";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { File, Paths } from "expo-file-system";
import QRCode from "qrcode";

// Imprimir o compartir las etiquetas (plan móvil F4): la hoja es HTML del core y expo-print la
// manda a la impresora del sistema o la guarda como PDF.

const MM_TO_POINTS = 72 / 25.4;

/** El SVG del QR de cada código distinto (los mismos ajustes que la web). */
export async function qrSvgs(codes: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(codes.map((code) => code.trim()).filter(Boolean))];
  const entries = await Promise.all(unique.map(async (code) => [code, await QRCode.toString(code, { type: "svg", errorCorrectionLevel: "M", margin: 2, width: 160 })] as const));
  return Object.fromEntries(entries);
}

export async function labelHtml(items: LabelItem[], settings: ProductLabelSettings) {
  return labelSheetHtml({ items, settings, qrSvgByCode: await qrSvgs(items.map((item) => item.code)) });
}

/** Abre el diálogo de impresión del teléfono (impresoras Wi-Fi, "Guardar como PDF"…). */
export async function printLabels(items: LabelItem[], settings: ProductLabelSettings) {
  await Print.printAsync({ html: await labelHtml(items, settings) });
}

/** Arma el PDF del tamaño del papel y abre "Compartir" (WhatsApp, Drive, correo…). */
export async function shareLabelsPdf(items: LabelItem[], settings: ProductLabelSettings) {
  const d = calculateLabelDimensions(settings);
  const { base64 } = await Print.printToFileAsync({
    html: await labelHtml(items, settings),
    width: Math.round(d.pageWidthMm * MM_TO_POINTS),
    height: Math.round(d.pageHeightMm * MM_TO_POINTS),
    base64: true,
  });
  if (!base64) throw new Error("No se pudo armar el PDF.");
  // Se guarda en la carpeta de la app: el archivo que deja expo-print no siempre se puede
  // compartir (en Expo Go "Not allowed to read file"), y así además se llama etiquetas.pdf.
  const file = new File(Paths.cache, "etiquetas.pdf");
  if (file.exists) file.delete();
  file.create();
  file.write(base64ToBytes(base64));
  if (!(await Sharing.isAvailableAsync())) throw new Error("Este teléfono no permite compartir archivos.");
  await Sharing.shareAsync(file.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf", dialogTitle: "Etiquetas" });
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const SETTINGS_FILE = "label-settings.json";

/** La configuración se recuerda en el teléfono; si no se puede leer, se usa la de siempre. */
export function loadLabelSettings(): ProductLabelSettings {
  try {
    const file = new File(Paths.document, SETTINGS_FILE);
    return parseLabelSettings(file.exists ? file.textSync() : null);
  } catch {
    return parseLabelSettings(null);
  }
}

export function saveLabelSettings(settings: ProductLabelSettings) {
  try {
    const file = new File(Paths.document, SETTINGS_FILE);
    if (!file.exists) file.create();
    file.write(JSON.stringify(settings));
  } catch {
    // No se recuerda, pero se imprime igual.
  }
}
