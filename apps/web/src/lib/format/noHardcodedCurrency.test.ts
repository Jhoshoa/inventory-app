// Plan Internacional I2: lo que ve un negocio sale de su moneda (storeFormat / useStoreFormat).
// Esta prueba falla si aparece un "Bs" o "BOB" fijo en código de la tienda. Quedan permitidos
// el formato boliviano (lib/format), Plataforma y lo que cobramos a las tiendas (en Bs), la
// página de marketing y los valores por defecto que imitan a Bolivia a propósito.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "..");

const ALLOWED = [
  "src/lib/format/",
  "src/features/platform/",
  "app/(platform)/",
  "app/(marketing)/",
  "src/features/marketing/",
  "src/features/subscription/",
  "src/features/settings/billing.ts",
  "src/features/settings/components/MyStoresCard.tsx",
  // Valores por defecto = Bolivia (mismo texto que antes de I2 si no se pasa la moneda).
  "src/features/pos/schemas.ts",
  "src/features/products/label-export.ts",
  "src/features/settings/components/DiscountPolicyForm.tsx",
  // El catálogo de países del registro (espejo del backend; cada país con su moneda).
  "src/lib/countries.ts",
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) return [];
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Sin comentarios: la documentación puede nombrar "Bs" como ejemplo. */
function code(text: string) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1").replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "");
}

describe("sin moneda boliviana fija en la tienda", () => {
  it("no hay 'Bs' ni 'BOB' fuera de lib/format, Plataforma y marketing", () => {
    const offenders: string[] = [];
    for (const path of [...files(join(ROOT, "src")), ...files(join(ROOT, "app"))]) {
      const rel = relative(ROOT, path).split(sep).join("/");
      if (ALLOWED.some((allowed) => rel.startsWith(allowed))) continue;
      code(readFileSync(path, "utf8"))
        .split("\n")
        .forEach((line, index) => {
          if (/\bBs\b|["'`]BOB["'`]/.test(line)) offenders.push(`${rel}:${index + 1}: ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });

  it("el formatCurrency boliviano (lib/format/currency) solo se usa en Plataforma o como valor por defecto", () => {
    // Una pantalla de la tienda formatea con useStoreFormat() o storeFormat(session.storeLocale).
    // Un helper puede recibir la moneda y caer en Bs si no se la pasan: lo importa como
    // `bolivianCurrency` para que se note que es solo el valor por defecto.
    const offenders: string[] = [];
    for (const path of [...files(join(ROOT, "src")), ...files(join(ROOT, "app"))]) {
      const rel = relative(ROOT, path).split(sep).join("/");
      if (ALLOWED.some((allowed) => rel.startsWith(allowed))) continue;
      const text = readFileSync(path, "utf8");
      const imported = /import \{([^}]*)\} from "@\/lib\/format\/currency"/.exec(text)?.[1] ?? "";
      if (/\bformatCurrency\b(?!\s+as\s+bolivianCurrency)/.test(imported)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});
