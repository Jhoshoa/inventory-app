// Graba la app para un rubro de verticals.json (tienda de barrio, farmacia, ...) en 9:16.
//
//   python3 promo/seed_demo.py --profile farmacia --sales 10
//   PROMO_PROFILE=farmacia node promo/record-vertical.mjs <carpeta> [--standalone]
//
// Sin opciones graba solo la app (inicio, vender, cobrar, stock, cierre de caja), para
// que assemble.py la ponga entre las tomas de Higgsfield. --standalone le agrega la
// portada del rubro y el cierre "Prueba gratis 30 días". La grabacion cierra la caja:
// para repetirla, `seed_demo.py --profile <rubro>` la reabre.

import { readFileSync } from "node:fs";
import { OUTRO, launch, login, openStudio, profile } from "./studio.mjs";

const out = process.argv[2];
const standalone = process.argv.includes("--standalone");
if (!out || !profile) throw new Error("Uso: PROMO_PROFILE=<rubro> node promo/record-vertical.mjs <carpeta> [--standalone]");
const vertical = JSON.parse(readFileSync(new URL("verticals.json", import.meta.url), "utf8")).verticals[profile];
const flow = vertical.app;

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const addButton = (app, name) => app.getByRole("button", { name: new RegExp(`^${escape(name)}, agregar`, "i") });

const browser = await launch();
const s = await openStudio(browser, await login(browser), out, `${profile}${standalone ? "" : "-app"}`);
const { app, wait } = s;

await s.card("");
await s.loadApp("/dashboard");
await s.start();

if (standalone) {
  await s.card(`<div class="kicker in1">${vertical.label}</div>
    <div class="big in1" style="font-size:40px">${flow.intro[1].replace(/<br>([^<]*)$/, "<br><em>$1</em>")}</div>
    <div class="lead in2">${flow.intro[2]}</div>`);
  await wait(2600);
}
await s.caption(flow.intro[0], flow.intro[1], flow.intro[2]);
await s.hideCard();
await wait(2300);
await s.shot("inicio");

await s.caption(...flow.sellCaption);
await s.tap(app.getByRole("link", { name: "Vender", exact: true }), { pause: 900 });
for (const name of flow.taps) await s.tap(addButton(app, name), { pause: 260 });
await wait(250);
await s.type(app.getByPlaceholder("Buscar o escanear"), flow.search[0]);
await wait(700);
await s.tap(addButton(app, flow.search[1]), { pause: 600 });
await s.shot("vender");

await s.caption(...flow.payCaption);
await s.tap(app.getByRole("button", { name: /^Cobrar/ }), { pause: 800 });
if (flow.pay === "efectivo") {
  // El primer billete que alcanza (20, 50, 100...): asi se ve el cambio.
  const chips = app.getByRole("button", { name: /^\d+$/ });
  const total = Number((await app.getByText(/^Total a cobrar$/).locator("..").innerText()).match(/([\d.]+,\d\d)/)[1].replace(/\./g, "").replace(",", "."));
  let chosen = null;
  for (const chip of await chips.all()) {
    if (Number(await chip.innerText()) >= total) { chosen = chip; break; }
  }
  await s.tap(chosen ?? app.getByRole("button", { name: "Justo" }), { pause: 1500 });
} else {
  await s.tap(app.getByText(/^QR$/), { pause: 900 });
}
await s.shot("cobrar");
await s.tap(app.getByRole("button", { name: /Confirmar venta/ }), { pause: 300 });
await app.getByText("Venta registrada").waitFor();
await s.caption(...flow.doneCaption);
await s.hideFinger();
await wait(1900);
await s.shot("venta");

await s.caption(...flow.chipCaption);
await s.loadApp("/dashboard/products");
await s.tap(app.getByRole("button", { name: new RegExp(flow.chip) }), { pause: 1900 });
await s.hideFinger();
await s.shot("stock");

await s.caption(...flow.cashCaption);
await s.loadApp("/dashboard/caja");
await s.tap(app.getByRole("button", { name: /^Cerrar caja$/ }).first(), { pause: 800 });
const sheet = await app.locator("body").innerText();
const expected = [...sheet.matchAll(/Debería haber\s*Bs\s*([\d.,]+)\s*Diferencia/g)].at(-1)[1].replace(/\./g, "");
await s.type(app.getByLabel(/Efectivo contado/), expected);
await wait(900);
await s.shot("cierre");
await s.tap(app.getByRole("button", { name: /^Cerrar caja$/ }).last(), { pause: 400 });
await s.hideFinger();
await s.caption("Caja", "Caja cuadrada.<br>Día cerrado.", "El reporte del día queda guardado.");
await wait(2200);
await s.shot("cerrada");

if (standalone) {
  await s.card(OUTRO.replace("Inventario,<br>ventas y caja<br>en <em>tu celular</em>", `${(vertical.outro.includes("<br>") ? vertical.outro : vertical.outro.replace(/ (\S+)$/, "<br><em>$1</em>"))}`));
  await wait(3500);
  await s.shot("cta");
}

const result = await s.finish(`tiendamiga-${profile}-${standalone ? "demo" : "app"}-9x16.webm`);
await browser.close();
console.log(JSON.stringify(result));
