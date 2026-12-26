// Igual que la prueba de la web (apps/web/src/lib/format/noHardcodedCurrency.test.ts), para el
// core: las reglas de Vender y Productos las usan la web y el móvil en tiendas de varios países,
// así que reciben la moneda del negocio y nunca caen en "Bs" por su cuenta. Solo `format/` (el
// formato boliviano por defecto y la tabla de billetes por moneda) y `countries.ts` la nombran.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = __dirname;
const ALLOWED = ["format/", "countries.ts"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

/** Sin comentarios: la documentación puede nombrar "Bs" como ejemplo. */
function code(text: string) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("sin moneda boliviana fija en el core", () => {
  const sources = files(SRC)
    .map((path) => ({ rel: relative(SRC, path).split(sep).join("/"), text: readFileSync(path, "utf8") }))
    .filter(({ rel }) => !ALLOWED.some((allowed) => rel.startsWith(allowed)));

  it("revisa los módulos de Vender y Productos", () => {
    expect(sources.map(({ rel }) => rel)).toEqual(expect.arrayContaining(["pos/cart.ts", "products/detail.ts"]));
  });

  it("no hay 'Bs' ni 'BOB' fuera de format/ y countries.ts", () => {
    const offenders = sources.flatMap(({ rel, text }) =>
      code(text)
        .split("\n")
        .flatMap((line, index) => (/\bBs\b|["'`]BOB["'`]/.test(line) ? [`${rel}:${index + 1}: ${line.trim()}`] : [])),
    );
    expect(offenders).toEqual([]);
  });

  it("nadie usa el formatCurrency boliviano ni storeFormat() sin la tienda", () => {
    const offenders = sources.flatMap(({ rel, text }) => {
      const body = code(text);
      const bolivian = /import \{[^}]*\bformatCurrency\b[^}]*\} from "\.\.\/format\/currency"/.test(body);
      return bolivian || /\bstoreFormat\(\s*\)/.test(body) ? [rel] : [];
    });
    expect(offenders).toEqual([]);
  });
});
