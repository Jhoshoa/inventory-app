import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { colors, controlHeight, radius } from "@inventory/core/design-tokens";
import { describe, expect, it } from "vitest";

// El móvil usa los colores del core; la web, las variables de globals.css. Si alguien
// cambia uno solo, este test avisa (plan móvil C1).
// vitest corre desde apps/web (jsdom no acepta URLs file: de import.meta).
const css = readFileSync(resolve(process.cwd(), "app/globals.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const panel = { ...block(":root"), ...block(".theme-app") };
const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

describe("colores del panel: web y core iguales", () => {
  it("cada color del core es la variable CSS del panel", () => {
    for (const [group, values] of Object.entries(colors)) {
      for (const [key, value] of Object.entries(values)) {
        expect(panel[`color-${kebab(group)}-${kebab(key)}`], `${group}.${key}`).toBe(value);
      }
    }
  });

  it("cada color del panel está en el core", () => {
    const inCore = Object.entries(colors).flatMap(([group, values]) =>
      Object.keys(values).map((key) => `color-${kebab(group)}-${kebab(key)}`),
    );
    expect(Object.keys(panel).filter((name) => name.startsWith("color-")).sort()).toEqual(inCore.sort());
  });

  it("radios y alto de los controles", () => {
    expect(`${radius.control / 16}rem`).toBe(panel["radius-control"]);
    expect(`${radius.card / 16}rem`).toBe(panel["radius-card"]);
    expect(`${controlHeight / 16}rem`).toBe(panel["height-control"]);
  });
});
