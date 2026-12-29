import { MAX_LOAD_FILE_BYTES, parseStockCsv, type ParseResult } from "@inventory/core/transfers/stockLoad";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";

export type PickedStockFile = { name: string; result: ParseResult } | null;

/**
 * Elegir la planilla en el teléfono (Archivos, Drive, Descargas…) y leerla. null = se canceló.
 * Algunos teléfonos marcan un CSV como texto o como "cualquier archivo": se acepta igual y lo
 * decide el lector.
 */
export async function pickStockFile(): Promise<PickedStockFile> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ["text/csv", "text/comma-separated-values", "text/plain", "application/vnd.ms-excel", "*/*"],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (picked.canceled || !picked.assets?.[0]) return null;
  const asset = picked.assets[0];
  if ((asset.size ?? 0) > MAX_LOAD_FILE_BYTES) return { name: asset.name, result: { ok: false, message: "El archivo es muy grande (máximo 1 MB)." } };
  if (/\.xlsx?$/i.test(asset.name)) {
    return { name: asset.name, result: { ok: false, message: "Es un archivo de Excel. Guárdalo como CSV (Archivo › Guardar como › CSV) y elígelo otra vez." } };
  }
  let text: string;
  try {
    text = await readText(asset.uri);
  } catch {
    return { name: asset.name, result: { ok: false, message: "No se pudo leer el archivo." } };
  }
  return { name: asset.name, result: parseStockCsv(text) };
}

/**
 * En Expo Go la copia del selector queda fuera de la carpeta de la app y `File.text()` la
 * rechaza ("Missing 'READ' permission"); en el APK sí es de la app. `fetch` la lee en ambos.
 */
export async function readText(uri: string): Promise<string> {
  try {
    return await new File(uri).text();
  } catch (error) {
    const response = await fetch(uri);
    if (!response.ok && response.status !== 0) throw error;
    return response.text();
  }
}
