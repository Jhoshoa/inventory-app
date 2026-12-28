import { exportFilename } from "@inventory/core/reports/movements";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { api } from "@/data/api";

// Descargas en el celular (plan móvil F5): el CSV viene del backend con la sesión del teléfono,
// se guarda en la carpeta de la app y se comparte (Drive, WhatsApp, correo, Archivos…).

export type ExportKind = "products" | "sales" | "stock-movements" | "cash-movements";

export interface ExportRange {
  from: string;
  to: string;
  all?: boolean;
}

/** Los mismos parámetros que la web: días de la tienda, y `branch=all` para todas las sucursales. */
export function exportQuery(kind: ExportKind, range: ExportRange) {
  if (kind === "products") return {};
  return { from_date: range.from, to_date: range.to, ...(range.all ? { branch: "all" } : {}) };
}

export async function downloadExport(kind: ExportKind, range: ExportRange) {
  const body = await api.request<unknown>(`/exports/${kind}.csv`, { query: exportQuery(kind, range), headers: { Accept: "text/csv" }, timeoutMs: 60_000 });
  const text = typeof body === "string" ? body : body === null ? "" : JSON.stringify(body);
  const file = new File(Paths.cache, exportFilename(kind, range.from, range.to));
  if (file.exists) file.delete();
  file.create();
  file.write(text);
  if (!(await Sharing.isAvailableAsync())) throw new Error("Este teléfono no permite compartir archivos.");
  await Sharing.shareAsync(file.uri, { mimeType: "text/csv", UTI: "public.comma-separated-values-text", dialogTitle: "Descargar" });
  return file.uri;
}
