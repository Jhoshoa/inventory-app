// Recorre la app en tamaño celular y guarda capturas, para planear las tomas del video.
import { chromium } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";

const account = JSON.parse(readFileSync(new URL("./demo-account.local.json", import.meta.url), "utf8"));
const out = process.argv[2];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 405, height: 720 }, deviceScaleFactor: 2, locale: "es-BO", timezoneId: "America/La_Paz", hasTouch: false });
const page = await context.newPage();
let n = 0;
const shot = async (name) => page.screenshot({ path: `${out}/${String(++n).padStart(2, "0")}-${name}.png` });

await page.goto("http://localhost:3010/login");
await page.getByLabel("Correo electrónico").fill(account.email);
await page.getByLabel("Contraseña", { exact: true }).fill(account.password);
await page.getByRole("button", { name: "Entrar" }).click();
await page.waitForURL("**/dashboard");
await page.waitForTimeout(1500);
await shot("inicio");

const steps = process.argv.slice(3);
for (const step of steps) {
  const [kind, ...rest] = step.split(":");
  const arg = rest.join(":");
  if (kind === "go") await page.goto(`http://localhost:3010${arg}`);
  if (kind === "click") await page.getByRole("button", { name: new RegExp(arg, "i") }).first().click();
  if (kind === "link") await page.getByRole("link", { name: new RegExp(arg, "i") }).first().click();
  if (kind === "text") await page.getByText(new RegExp(arg, "i")).first().click();
  if (kind === "fill") { const [label, value] = arg.split("="); await page.getByLabel(new RegExp(label, "i")).first().fill(value); }
  if (kind === "scroll") await page.mouse.wheel(0, Number(arg));
  if (kind === "dump") console.log((await page.locator("body").innerText()).slice(0, 2500));
  if (kind === "buttons") console.log(await page.getByRole("button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") || e.textContent.trim()).filter(Boolean).join(" | ")));
  await page.waitForTimeout(1200);
  if (kind !== "dump" && kind !== "buttons") await shot(kind + "-" + arg.replace(/[^a-z0-9]+/gi, "_").slice(0, 30));
}
await browser.close();
