/**
 * Un código leído (lector USB/Bluetooth, cámara o escrito a mano) → los valores con los que
 * buscarlo, en orden.
 *
 * Los códigos de producto son A-Z, 0-9 y guion, guardados en mayúsculas. Lo leído puede
 * llegar distinto sin que la persona haga nada mal:
 * - **En minúsculas:** con Bloq Mayús activado, el lector (que "teclea") invierte las letras.
 * - **Con otro símbolo en vez del guion:** el lector teclea por la posición de la tecla, no
 *   por el símbolo. Con el lector en inglés y la computadora en español, la tecla del guion
 *   escribe `'`; al revés, sale `/`. En alemán, `ß`.
 * - **Con espacios o caracteres invisibles** (prefijos y sufijos que traen algunos lectores).
 *
 * Solo se cambian caracteres que un código válido nunca tiene, así que ningún código real
 * se confunde con otro.
 */
const DASH_LOOKALIKES = /['/ß´?_–—]/g;
const INVISIBLE = /[\u0000-\u001f\u007f\u200b-\u200d\ufeff]/g;

export function scannedCodeCandidates(raw: string): string[] {
  const value = raw.replace(INVISIBLE, "").trim();
  if (!value) return [];
  const upper = value.toUpperCase();
  const dashed = upper.replace(DASH_LOOKALIKES, "-");
  return [...new Set([value, upper, dashed])];
}

/** El mismo código, como se guarda (para mostrarlo o para crear un producto con él). */
export function normalizeScannedCode(raw: string): string {
  const candidates = scannedCodeCandidates(raw);
  return candidates[candidates.length - 1] ?? "";
}

/**
 * Lector "de teclado" (USB o Bluetooth): escribe un código entero en milisegundos y manda
 * Enter. Una persona no teclea tan rápido, así que el ritmo distingue al lector.
 *
 * `feed` recibe cada tecla con su hora. Devuelve el código cuando llega Enter tras una ráfaga
 * rápida de al menos `minLength` caracteres; si no, null (y lo escrito por una persona sigue
 * su camino normal).
 */
export type ScannerBurstOptions = { minLength?: number; maxGapMs?: number };

export function createScannerBurst({ minLength = 4, maxGapMs = 50 }: ScannerBurstOptions = {}) {
  let buffer = "";
  let lastAt = 0;
  return {
    feed(key: string, at: number): string | null {
      const fast = buffer.length === 0 || at - lastAt <= maxGapMs;
      lastAt = at;
      if (key === "Enter") {
        const code = fast && buffer.length >= minLength ? buffer : null;
        buffer = "";
        return code;
      }
      if (key.length !== 1) {
        buffer = "";
        return null;
      }
      buffer = fast ? buffer + key : key;
      return null;
    },
    /** Lo que va de la ráfaga actual (vacío si no hay). */
    pending(): string {
      return buffer;
    },
    reset() {
      buffer = "";
    },
  };
}
