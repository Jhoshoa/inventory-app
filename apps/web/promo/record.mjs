// Graba el video promocional 9:16 (1080x1920) de Tu Tiendamiga contra el stack LOCAL.
//
//   python3 promo/seed_demo.py            # deja la caja de la tienda demo abierta
//   node promo/record.mjs <carpeta> [--app-only]
//
// --app-only: sin portada ni cierre, para combinar con tomas de Higgsfield.
// Los videos por seccion estan en record-sections.mjs.

import { OUTRO, launch, login, openStudio } from "./studio.mjs";

const out = process.argv[2];
const appOnly = process.argv.includes("--app-only");
if (!out) throw new Error("Uso: node promo/record.mjs <carpeta> [--app-only]");

const browser = await launch();
const s = await openStudio(browser, await login(browser), out, appOnly ? "app" : "promo");
const { app, wait } = s;

await s.card("");
await s.loadApp("/dashboard");
await s.start();

if (!appOnly) {
  await s.card(`<div class="stamp in3">30 días<br>gratis</div>
    <div class="big in1">¿Todavía<br>anotas tus<br>ventas en un<br><em>cuaderno?</em></div>
    <div class="lead in2">Tu tienda entera, ordenada<br>desde tu celular.</div>`);
  await wait(3000);
}
await s.caption("Inicio", "Mira cuánto<br>vendiste hoy", "Ventas, tickets y cómo te pagaron.");
await s.hideCard();
await wait(2300);
await s.shot("inicio");

await s.caption("Vender", "Vende en<br>segundos", "Toca el producto o escanea su QR.");
await s.tap(app.getByRole("link", { name: "Vender", exact: true }), { pause: 900 });
await s.tap(app.getByRole("button", { name: /Pan Marraqueta, agregar/ }), { pause: 260 });
await s.tap(app.getByRole("button", { name: /Pan Marraqueta, agregar/ }), { pause: 260 });
await s.tap(app.getByRole("button", { name: /Pan Marraqueta, agregar/ }), { pause: 420 });
await s.tap(app.getByRole("button", { name: /Gaseosa Cola 2 Litros, agregar/ }), { pause: 420 });
await s.type(app.getByPlaceholder("Buscar o escanear"), "cafe");
await wait(650);
await s.tap(app.getByRole("button", { name: /Café Molido 250g, agregar/ }), { pause: 500 });
await s.shot("carrito");

await s.caption("Cobrar", "Efectivo, QR<br>o tarjeta", "Con el cambio calculado al instante.");
await s.tap(app.getByRole("button", { name: /^Cobrar/ }), { pause: 700 });
await s.tap(app.getByText(/^QR$/), { pause: 500 });
await s.tap(app.getByRole("button", { name: /Confirmar venta/ }), { pause: 300 });
await app.getByText("Venta registrada").waitFor();
await s.caption("Listo", "Venta<br>registrada", "El stock se descuenta solo.");
await s.hideFinger();
await wait(1900);
await s.shot("venta");

await s.caption("Productos", "Te avisa antes<br>de que te falte", "Stock bajo y vencimientos a la vista.");
await s.loadApp("/dashboard/products");
await s.tap(app.getByRole("button", { name: /Stock bajo/ }), { pause: 1700 });
await s.hideFinger();
await s.shot("stock");

await s.caption("Catálogo en línea", "Tus clientes<br>te piden en línea", "Arman su pedido y te llega por WhatsApp.");
await s.loadApp("/t/minimarket-dona-rosa");
await wait(500);
await s.tap(app.getByRole("button", { name: /Agregar/ }).nth(2), { pause: 450 });
await s.tap(app.getByRole("button", { name: /Agregar/ }).nth(1), { pause: 1100 });
await s.hideFinger();
await s.shot("catalogo");

await s.caption("Caja", "Cierra caja<br>sin sorpresas", "Lo que debería haber vs. lo que contaste.");
await s.loadApp("/dashboard/caja");
await s.tap(app.getByRole("button", { name: /^Cerrar caja$/ }).first(), { pause: 700 });
// La hoja de cierre muestra "Debería haber Bs 455,50 · Diferencia": se cuenta justo eso.
const sheetText = await app.locator("body").innerText();
const expected = [...sheetText.matchAll(/Debería haber\s*Bs\s*([\d.,]+)\s*Diferencia/g)].at(-1)[1].replace(/\./g, "");
await s.type(app.getByLabel(/Efectivo contado/), expected);
await wait(900);
await s.shot("cierre");
await s.tap(app.getByRole("button", { name: /^Cerrar caja$/ }).last(), { pause: 400 });
await s.hideFinger();
await s.caption("Caja", "Caja cuadrada.<br>Día cerrado.", "El reporte del día queda guardado.");
await wait(2300);
await s.shot("cerrada");

if (!appOnly) {
  await s.card(OUTRO);
  await wait(3800);
  await s.shot("cta");
}

const result = await s.finish(appOnly ? "tiendamiga-app-9x16.webm" : "tiendamiga-promo-9x16.webm");
await browser.close();
console.log(JSON.stringify(result, null, 2));
