/**
 * Fase 4c (web y celular): leer la planilla `codigo,cantidad` en el navegador o el teléfono. Acepta `,` o `;` (Excel en
 * español guarda con `;`), comillas, BOM y una fila de títulos opcional. La API revisa
 * cada fila de nuevo: esto solo arma la lista.
 */
export const MAX_LOAD_ROWS = 1000;

export interface ParsedRow {
  /** Línea del archivo (1 = la primera), para que el error diga dónde está. */
  line: number;
  code: string;
  /** null = no es un número entero; la API lo marca como error en esa fila. */
  quantity: number | null;
}

export type ParseResult = { ok: true; rows: ParsedRow[] } | { ok: false; message: string };

function splitLine(line: string, separator: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === separator) {
      cells.push(cell);
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells.map((value) => value.trim());
}

function quantityOf(value: string): number | null {
  const text = value.replace(/\s/g, "");
  return /^-?\d+$/.test(text) ? Number(text) : null;
}

const HEADER = /^(c[oó]digo|codigo|code|sku)$/i;

export function parseStockCsv(text: string): ParseResult {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const first = lines.find((line) => line.trim()) ?? "";
  const separator = first.includes(";") && !first.includes(",") ? ";" : ",";
  const rows: ParsedRow[] = [];
  lines.forEach((raw, index) => {
    if (!raw.trim()) return;
    const [code = "", quantity = ""] = splitLine(raw, separator);
    // La fila de títulos ("codigo,cantidad") no es un producto.
    if (rows.length === 0 && HEADER.test(code) && quantityOf(quantity) === null) return;
    rows.push({ line: index + 1, code, quantity: quantityOf(quantity) });
  });
  if (rows.length === 0) return { ok: false, message: "El archivo no tiene filas. Usa dos columnas: codigo,cantidad." };
  if (rows.length > MAX_LOAD_ROWS) {
    return { ok: false, message: `Son ${rows.length} filas; el máximo es ${MAX_LOAD_ROWS}. Divide el archivo en partes.` };
  }
  return { ok: true, rows };
}

/** Lo que devuelve POST /stock-loads por cada fila: el producto que encontró o el error. */
export interface StockLoadRow {
  line: number;
  code: string;
  quantity: number | null;
  product_id: string | null;
  product_name: string | null;
  current: number | null;
  error: string | null;
}

export interface StockLoadCheck {
  rows: StockLoadRow[];
  errors: number;
  units: number;
  applied: boolean;
  /** La clave de esta revisión: cargar con ella dos veces suma una sola vez. */
  load_key: string | null;
  /** Esta clave ya se había cargado (un reintento): no se sumó otra vez. */
  already_applied: boolean;
  /** El mismo contenido ya se cargó hace poco en esta sucursal. */
  repeat: { loaded_at: string; units: number } | null;
}

/** El tope del archivo (como la web): más de 1 MB no es una planilla de stock. */
export const MAX_LOAD_FILE_BYTES = 1_000_000;

/** El cuerpo de POST /stock-loads: revisar (`apply=false`) o cargar con la clave de la revisión. */
export function stockLoadBody(rows: ParsedRow[], apply: boolean, options: { loadKey?: string | null; confirmRepeat?: boolean } = {}) {
  return { rows, apply, load_key: options.loadKey ?? null, confirm_repeat: options.confirmRepeat ?? false };
}

/** Una respuesta de una API anterior puede no traer los campos nuevos. */
export function normalizeStockLoad(data: Partial<StockLoadCheck> & Pick<StockLoadCheck, "rows" | "errors" | "units" | "applied">): StockLoadCheck {
  return { ...data, load_key: data.load_key ?? null, already_applied: data.already_applied ?? false, repeat: data.repeat ?? null };
}
