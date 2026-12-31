import { describe, expect, it } from "vitest";
import { createScannerBurst, normalizeScannedCode, scannedCodeCandidates } from "./scanCode";

describe("scannedCodeCandidates", () => {
  it("un código de barras normal se busca tal cual", () => {
    expect(scannedCodeCandidates("7791234567890")).toEqual(["7791234567890"]);
  });

  it("con Bloq Mayús activado igual encuentra el código en mayúsculas", () => {
    expect(scannedCodeCandidates("pan-01")).toEqual(["pan-01", "PAN-01"]);
  });

  it("lector en inglés con la computadora en español: el guion llega como apóstrofo", () => {
    expect(scannedCodeCandidates("PAN'01")).toContain("PAN-01");
    expect(scannedCodeCandidates("pan'01").at(-1)).toBe("PAN-01");
  });

  it("lector en español con la computadora en inglés: el guion llega como barra", () => {
    expect(scannedCodeCandidates("PAN/01").at(-1)).toBe("PAN-01");
  });

  it("quita espacios y caracteres invisibles que agregan algunos lectores", () => {
    expect(scannedCodeCandidates("\u0002 ARR-5 \r\n")).toEqual(["ARR-5"]);
  });

  it("vacío no busca nada", () => {
    expect(scannedCodeCandidates("  \t")).toEqual([]);
    expect(normalizeScannedCode("")).toBe("");
  });

  it("normalizeScannedCode da el código como se guarda", () => {
    expect(normalizeScannedCode(" arr'5 ")).toBe("ARR-5");
  });
});

describe("createScannerBurst", () => {
  const type = (burst: ReturnType<typeof createScannerBurst>, text: string, start: number, gap: number) => {
    let at = start;
    let result: string | null = null;
    for (const key of [...text, "Enter"]) {
      result = burst.feed(key, at);
      at += gap;
    }
    return result;
  };

  it("un lector (ms entre teclas) entrega el código al llegar Enter", () => {
    expect(type(createScannerBurst(), "7791234567890", 1000, 8)).toBe("7791234567890");
  });

  it("una persona tecleando no se toma por lector", () => {
    expect(type(createScannerBurst(), "7791234567890", 1000, 180)).toBeNull();
  });

  it("muy corto no es un código (p. ej. una tecla y Enter)", () => {
    expect(type(createScannerBurst(), "12", 1000, 5)).toBeNull();
  });

  it("una pausa larga empieza una ráfaga nueva", () => {
    const burst = createScannerBurst();
    burst.feed("x", 0);
    expect(type(burst, "PAN-01", 5000, 6)).toBe("PAN-01");
  });

  it("una tecla especial (flecha, Tab) corta la ráfaga", () => {
    const burst = createScannerBurst();
    for (const [i, key] of [..."7791", "Tab", ..."23"].entries()) burst.feed(key, i * 5);
    expect(burst.feed("Enter", 40)).toBeNull();
  });
});
