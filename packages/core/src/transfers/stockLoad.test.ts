import { describe, expect, it } from "vitest";
import { parseStockCsv } from "./stock-load";

describe("parseStockCsv", () => {
  it("reads codigo,cantidad with a header, BOM and Windows lines", () => {
    expect(parseStockCsv("\uFEFFcodigo,cantidad\r\nARR-1,10\r\n\r\n7770001,5\r\n")).toEqual({
      ok: true,
      rows: [
        { line: 2, code: "ARR-1", quantity: 10 },
        { line: 4, code: "7770001", quantity: 5 },
      ],
    });
  });

  it("reads semicolons from Excel in Spanish and quoted codes", () => {
    expect(parseStockCsv('Código;Cantidad\n"A;1";3\nB-2; 4 ')).toEqual({
      ok: true,
      rows: [
        { line: 2, code: "A;1", quantity: 3 },
        { line: 3, code: "B-2", quantity: 4 },
      ],
    });
  });

  it("keeps rows with a bad quantity so the API says which line", () => {
    const result = parseStockCsv("ARR-1,diez\nARR-2,1.5\nARR-3,");
    expect(result.ok && result.rows.map((row) => row.quantity)).toEqual([null, null, null]);
  });

  it("refuses an empty file or too many rows", () => {
    expect(parseStockCsv("codigo,cantidad\n").ok).toBe(false);
    const big = Array.from({ length: 1001 }, (_, i) => `C${i},1`).join("\n");
    const result = parseStockCsv(big);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toMatch(/máximo es 1000/);
  });
});
