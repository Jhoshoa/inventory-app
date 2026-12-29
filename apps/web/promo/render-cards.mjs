// Dibuja en PNG 1080x1920 los textos que van sobre las tomas de Higgsfield, con las
// mismas fuentes y estilo que las grabaciones de la app. Lo llama assemble.py.
//
//   node promo/render-cards.mjs <rubro> <carpeta>
//
// Genera <rubro>-hook.png y <rubro>-payoff.png (texto arriba, fondo transparente),
// <rubro>-outro.png (cierre con "Prueba gratis 30 días") y, para probar el armado sin
// tomas todavia, <rubro>-placeholder-hook.png / -payoff.png.

import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OUTRO, STAGE } from "./studio.mjs";

const [name, out] = process.argv.slice(2);
if (!name || !out) throw new Error("Uso: node promo/render-cards.mjs <rubro> <carpeta>");
const vertical = JSON.parse(readFileSync(new URL("verticals.json", import.meta.url), "utf8")).verticals[name];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 405, height: 720 }, deviceScaleFactor: 1080 / 405 });
await page.setContent(STAGE);
await page.evaluate(() => document.fonts.ready);
// Sin celular ni dedo: solo el texto, con una sombra arriba para que se lea sobre el video.
await page.addStyleTag({
  content: `#phone,#finger,#step{display:none}
    html.overlay,body.overlay{background:transparent!important;background-image:none!important}
    body.overlay::before{content:"";position:absolute;inset:0 0 auto 0;height:300px;background:linear-gradient(rgba(10,14,40,.72),rgba(10,14,40,.38) 55%,transparent)}
    body.overlay #caption{top:46px}
    body.overlay #title{font-size:29px;line-height:1.06}
    body.overlay #title em{font-style:normal;color:var(--sun)}
    #caption.swap{animation:none}`,
});

const shot = (file, transparent) => page.screenshot({ path: join(out, file), omitBackground: transparent });

for (const key of ["hook", "payoff"]) {
  const [tag, title, sub] = vertical.shots[key].caption;
  await page.evaluate(() => { document.body.classList.add("overlay"); document.documentElement.classList.add("overlay"); });
  await page.evaluate(([a, b, c]) => promo.caption(a, b, c), [tag, title, sub]);
  await shot(`${name}-${key}.png`, true);

  // Marcador de posicion: la misma toma, con la escena descrita en vez del video.
  await page.evaluate(() => { document.body.classList.remove("overlay"); document.documentElement.classList.remove("overlay"); });
  await page.evaluate(([a, b]) => promo.card(`<div class="kicker">Toma de Higgsfield · ${a}</div><div class="lead" style="font-size:13px">${b}</div>`), [key, vertical.shots[key].prompt]);
  await page.evaluate(() => promo.caption("", "", ""));
  await page.waitForTimeout(450);
  await shot(`${name}-placeholder-${key}.png`, false);
  await page.evaluate(() => promo.hideCard());
  await page.waitForTimeout(450);
}

const outro = OUTRO.replace("Inventario,<br>ventas y caja<br>en <em>tu celular</em>", (vertical.outro.includes("<br>") ? vertical.outro : vertical.outro.replace(/ (\S+)$/, "<br><em>$1</em>")))
  .replaceAll(/ in\d/g, "");
await page.evaluate((html) => promo.card(html.replaceAll("{{LOGO}}", `data:image/svg+xml;utf8,${encodeURIComponent(promo.logo)}`)), outro);
await page.waitForTimeout(400);
await shot(`${name}-outro.png`, false);
await browser.close();
