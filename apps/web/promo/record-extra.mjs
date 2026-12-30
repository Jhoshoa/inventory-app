// Videos 9:16 de las funciones que faltaban, contra el stack LOCAL (tienda minimarket):
//   08 escaneo (cámara + lector USB), 09 etiquetas con QR, 10 vender sin internet,
//   11 sucursales y transferencias.
//
//   python3 promo/seed_demo.py                         # caja abierta
//   node promo/fake-camera.mjs DR00011 "Gaseosa Cola 2 Litros" "Bs 12,00" promo/output/fake-camera.y4m
//   node promo/record-extra.mjs <carpeta> [escaneo|etiquetas|sinred|sucursales ...]
//
// Sucursales necesita Multi-sucursal activa en la tienda (Plataforma › Tiendas › Funciones,
// o una fila manual en store_features en local).

import { existsSync } from "node:fs";
import { OUTRO, launch, login, openStudio } from "./studio.mjs";

const out = process.argv[2];
if (!out) throw new Error("Uso: node promo/record-extra.mjs <carpeta> [escena ...]");
const ORDER = ["escaneo", "etiquetas", "sinred", "sucursales"];
const NUM = { escaneo: "08", etiquetas: "09", sinred: "10", sucursales: "11" };
const wanted = process.argv.slice(3).filter((a) => !a.startsWith("--"));
const camera = new URL("./output/fake-camera.y4m", import.meta.url).pathname;

const intro = (num, title, sub, chips) => `
  <div class="kicker in1">Tu Tiendamiga · ${num}</div>
  <div class="big in1" style="font-size:44px">${title}</div>
  <div class="lead in2">${sub}</div>
  <div class="chips in3">${chips.map((c) => `<span>${c}</span>`).join("")}</div>`;

// Escribe como un lector USB: rapidísimo y con Enter al final.
async function scanUsb(s, locator, code) {
  await s.tap(locator, { pause: 200 });
  for (const ch of code) { await locator.press(ch); await s.wait(28); }
  await locator.press("Enter");
}

const SCENES = {
  // ---------------------------------------------------------------------------------
  async escaneo(s) {
    const { app, wait } = s;
    await s.loadApp("/dashboard/pos");
    await s.start();
    await s.card(intro(NUM.escaneo, "Escanea<br>y <em>vende</em>", "Con la cámara del celular o un lector USB.", ["Códigos QR", "Códigos de barras", "Lector USB", "Sin escribir nada"]));
    await wait(2600);
    await s.caption("Escanear", "Apunta la<br>cámara al QR", "La del mismo celular, sin aparatos extra.");
    await s.hideCard();
    await wait(1100);
    await s.tap(app.getByRole("button", { name: "Cámara" }), { pause: 300 });
    const scanner = app.getByRole("heading", { name: "Escanear código", exact: true });
    await scanner.waitFor();
    await s.hideFinger();
    await wait(400);
    await s.shot("camara");
    // Se cierra solo al leer el código.
    await scanner.waitFor({ state: "hidden", timeout: 20_000 });
    await s.caption("Escanear", "¡Leído!<br>Ya está en<br>la venta", "Se cierra solo y suma el producto.");
    await wait(2200);
    await s.shot("leido");

    await s.caption("Lector USB", "¿Tienes<br>lector? <em>También</em>", "Pistoleas el código y entra al carrito.");
    await wait(900);
    await scanUsb(s, app.getByPlaceholder("Buscar o escanear"), "DR00008");
    await wait(1200);
    await scanUsb(s, app.getByPlaceholder("Buscar o escanear"), "DR00014");
    await wait(1400);
    await s.hideFinger();
    await s.shot("usb");

    await s.caption("Cobrar", "Cobra con<br>QR o efectivo", "Sin buscar ni escribir precios.");
    await s.tap(app.getByRole("button", { name: /Ver venta/ }), { pause: 1100 });
    await s.tap(app.getByRole("button", { name: /Ir a cobrar/ }), { pause: 800 });
    await s.tap(app.getByText(/^QR$/), { pause: 1100 });
    await s.tap(app.getByRole("button", { name: /Confirmar venta/ }), { pause: 300 });
    await app.getByText("Venta registrada").waitFor();
    await s.hideFinger();
    await s.caption("Listo", "Escaneado,<br>cobrado,<br><em>vendido</em>", "En segundos y sin errores de precio.");
    await wait(2300);
    await s.shot("venta");
  },
};

SCENES.etiquetas = async (s) => {
  const { app, wait } = s;
  await s.loadApp("/dashboard/products/labels");
  await s.start();
  await s.card(intro(NUM.etiquetas, "Etiquetas<br>con <em>QR</em>", "Imprime, pega en el estante y vende escaneando.", ["Nombre y precio", "Código QR", "Carta o A4", "6 tamaños"]));
  await wait(2600);
  await s.caption("Etiquetas", "Elige qué<br>productos", "Busca o filtra por stock y categoría.");
  await s.hideCard();
  await wait(1100);
  for (const name of ["Gaseosa Cola 2 Litros", "Yogur Frutilla 1 Litro", "Pan Marraqueta"]) {
    await s.tap(app.getByRole("button", { name: `Agregar ${name}`, exact: true }), { pause: 450 });
  }
  await s.scroll(-2000, { ms: 500 });
  await s.caption("Etiquetas", "¿Cuántas<br>de cada uno?", "Una por producto o una hoja entera.");
  for (let i = 0; i < 5; i++) await s.tap(app.getByRole("button", { name: "Una etiqueta más de Pan Marraqueta" }), { pause: 160 });
  for (let i = 0; i < 2; i++) await s.tap(app.getByRole("button", { name: "Una etiqueta más de Gaseosa Cola 2 Litros" }), { pause: 160 });
  await wait(700);
  await s.shot("elegidos");

  await s.caption("Diseño", "A tu medida", "Tamaño de hoja y de etiqueta, qué datos van.");
  await s.tap(app.getByRole("button", { name: "Siguiente: diseño" }), { pause: 900 });
  const size = app.getByLabel("Tamaño de etiqueta");
  await s.tap(size, { pause: 200 });
  await size.press("Escape"); // la lista nativa abierta se veria encima
  await wait(250);
  await size.selectOption({ label: "70 × 35 mm" });
  await wait(700);
  await s.shot("diseno");

  await s.caption("Imprimir", "Listas para<br><em>imprimir</em>", "En cualquier impresora, o descárgalas.");
  await s.tap(app.getByRole("button", { name: "Siguiente: imprimir" }), { pause: 600 });
  await s.hideFinger();
  await wait(2200);
  await s.shot("vista");
  await s.scroll(420, { ms: 1400 });
  await s.caption("En el estante", "Pégalas y<br>vende <em>escaneando</em>", "Cada QR suma el producto a la venta.");
  await wait(2600);
  await s.shot("hoja");
};

SCENES.sinred = async (s) => {
  const { app, wait, context } = s;
  const status = app.getByText(/En línea|Sin conexión|Sincronizando/).first();
  await s.loadApp("/dashboard/pos");
  await s.start();
  await s.card(intro(NUM.sinred, "Vende<br><em>sin internet</em>", "Si se corta la conexión, tu tienda no se detiene.", ["Sigue vendiendo", "Se guarda en el celular", "Se envía sola", "Sin perder ventas"]));
  await wait(2600);
  await s.caption("Sin internet", "¿Se cayó<br>el <em>internet</em>?", "Pasa en cualquier momento del día.");
  await s.hideCard();
  await wait(1400);
  await context.setOffline(true);
  await app.getByText(/Sin conexión/).first().waitFor({ timeout: 15_000 });
  await wait(1200);
  await s.shot("sin-conexion");
  await s.caption("Sin internet", "Sigue<br>vendiendo", "Los productos y precios están en tu celular.");
  for (let i = 0; i < 3; i++) await s.tap(app.getByRole("button", { name: /Pan Marraqueta, agregar/ }), { pause: 220 });
  await s.tap(app.getByRole("button", { name: /Gaseosa Cola 2 Litros, agregar/ }), { pause: 600 });
  await s.tap(app.getByRole("button", { name: /^Cobrar/ }).last(), { pause: 800 });
  await s.tap(app.getByRole("button", { name: "Justo", exact: true }), { pause: 700 });
  await s.tap(app.getByRole("button", { name: /Confirmar venta/ }), { pause: 1500 });
  await s.hideFinger();
  await s.caption("Sin internet", "Venta guardada<br>en el celular", "Queda lista para enviarse.");
  await wait(2200);
  await s.shot("guardada");
  const next = app.getByRole("button", { name: /Nueva venta/ });
  if (await next.isVisible().catch(() => false)) await s.tap(next, { pause: 900 });
  await s.tap(app.getByRole("button", { name: /Agua Sin Gas 2 Litros, agregar/ }), { pause: 500 });
  await s.tap(app.getByRole("button", { name: /^Cobrar/ }).last(), { pause: 800 });
  await s.tap(app.getByRole("button", { name: "Justo", exact: true }), { pause: 600 });
  await s.tap(app.getByRole("button", { name: /Confirmar venta/ }), { pause: 1200 });
  if (await next.isVisible().catch(() => false)) await s.tap(next, { pause: 900 });
  await s.hideFinger();
  await s.caption("Sin internet", "Las ventas<br><em>esperan</em>", "Ves cuántas faltan por enviar.");
  await wait(2400);
  await s.shot("por-enviar");
  await s.caption("Volvió", "Vuelve el<br>internet...", "Y se envían solas, sin hacer nada.");
  await context.setOffline(false);
  await app.getByText(/todo enviado/).first().waitFor({ timeout: 30_000 });
  await wait(600);
  await s.caption("Volvió", "Todo enviado.<br><em>Nada se perdió</em>", "Stock, caja y reportes al día.");
  await wait(2600);
  await s.shot("enviado");
  void status;
};

// Cambia la sucursal activa con el selector de arriba ("Estás en … · Cambiar").
async function switchBranch(s, name, { show = true } = {}) {
  const { app } = s;
  const open = app.getByRole("button", { name: /Cambiar/ }).first();
  const pick = app.getByRole("dialog").getByRole("button", { name: new RegExp(`^${name}`) });
  if (show) { await s.tap(open, { pause: 700 }); await s.tap(pick, { pause: 1200 }); }
  else { await open.click(); await pick.click(); await s.wait(1500); }
}

SCENES.sucursales = async (s) => {
  const { app, wait } = s;
  await s.loadApp("/dashboard/settings/sucursales");
  await s.start();
  await s.card(intro(NUM.sucursales, "Varias<br><em>sucursales</em>", "Cada una con su stock y su caja, todo en una cuenta.", ["Stock por sucursal", "Transferencias", "Encargados", "Reportes juntos"]));
  await wait(2600);
  await s.caption("Sucursales", "¿Abriste<br>otra tienda?", "Agrégala en segundos.");
  await s.hideCard();
  await wait(1200);
  // Cada corrida crea una sucursal nueva (la primera ciudad que falte), para mostrar el alta.
  const CITIES = [["El Alto", "Av. 6 de Marzo 1450"], ["Cochabamba", "Av. Heroínas 320"], ["Santa Cruz", "Av. Cañoto 880"], ["Oruro", "Calle Bolívar 410"], ["Tarija", "Calle Sucre 655"], ["Potosí", "Calle Linares 120"]];
  let city = null;
  for (const c of CITIES) {
    if (!(await app.getByRole("button", { name: `Acciones de ${c[0]}`, exact: true }).isVisible().catch(() => false))) { city = c; break; }
  }
  if (!city) throw new Error("Ya existen todas las sucursales de ejemplo");
  const [branch, address] = city;
  await s.tap(app.getByRole("button", { name: "Agregar sucursal" }), { pause: 700 });
  await s.type(app.getByPlaceholder("Ej.: Centro"), branch);
  await s.type(app.getByPlaceholder("Ej.: Av. Busch 120"), address);
  await s.tap(app.getByRole("dialog").getByRole("button", { name: "Agregar", exact: true }), { pause: 1400 });
  await s.hideFinger();
  await wait(900);
  await s.shot("sucursales");

  await s.caption("Transferir", "Manda<br>mercadería", "De una sucursal a otra, con su stock.");
  await s.loadApp("/dashboard/products/transferencias/nueva", { ready: app.getByText("Hacia", { exact: true }) });
  const to = app.getByLabel("Hacia");
  await s.tap(to, { pause: 200 });
  await to.selectOption({ label: branch });
  await wait(600);
  const search = app.getByPlaceholder("Buscar o escanear producto…");
  for (const [term, name, qty] of [["azucar", "Azúcar Blanca 1kg", "12"], ["fideo", "Fideo Tallarín 400g", "10"]]) {
    await s.type(search, term, { clear: true });
    await wait(800);
    await s.tap(app.getByRole("button", { name: new RegExp(`^${name}`) }).first(), { pause: 600 });
    await s.type(app.getByRole("textbox", { name: "Cantidad" }).or(app.getByRole("spinbutton", { name: "Cantidad" })).last(), qty, { clear: true });
    await wait(400);
  }
  await s.hideFinger();
  await wait(700);
  await s.shot("transferencia");
  await s.tap(app.getByRole("button", { name: "Enviar", exact: true }), { pause: 900 });
  const confirm = app.getByRole("dialog").getByRole("button", { name: /Enviar/ });
  if (await confirm.isVisible().catch(() => false)) await s.tap(confirm, { pause: 1200 });
  await s.hideFinger();
  await s.caption("Transferir", "En camino", "El stock sale de Principal al enviar.");
  await wait(2200);
  await s.shot("enviada");

  await s.caption(`En ${branch}`, "La otra<br>sucursal <em>recibe</em>", "Revisa lo que llegó y confirma.");
  await switchBranch(s, branch);
  await s.loadApp("/dashboard/products/transferencias");
  await s.tap(app.getByRole("link", { name: /T-\d+|Azúcar|Fideo|Principal/ }).first(), { pause: 1200 });
  await s.shot("por-recibir");
  await s.tap(app.getByRole("button", { name: "Confirmar recepción" }), { pause: 900 });
  const ok = app.getByRole("dialog").getByRole("button", { name: /Recibir|Confirmar/ });
  if (await ok.isVisible().catch(() => false)) await s.tap(ok, { pause: 1400 });
  await s.hideFinger();
  await s.caption(`En ${branch}`, `Stock sumado<br>en <em>${branch}</em>`, "Cada sucursal ve y vende lo suyo.");
  await wait(2400);
  await s.shot("recibida");
};

const scenes = ORDER.filter((n) => !wanted.length || wanted.includes(n));
if (scenes.includes("escaneo") && !existsSync(camera)) throw new Error(`Falta ${camera}: corre promo/fake-camera.mjs`);
const browser = await launch(scenes.includes("escaneo") ? [
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${camera}`,
] : []);
const state = await login(browser);
for (const name of scenes) {
  const s = await openStudio(browser, state, out, name, { permissions: name === "escaneo" ? ["camera"] : [] });
  await s.card("");
  try {
    await SCENES[name](s);
    await s.card(OUTRO);
    // Detrás de la tarjeta final se vuelve a Principal, para las demás escenas.
    if (name === "sucursales") await switchBranch(s, "Principal", { show: false }).catch(() => {});
    await s.wait(3000);
    console.log(JSON.stringify(await s.finish(`tiendamiga-${NUM[name]}-${name}-9x16.webm`)));
  } catch (error) {
    await s.page.screenshot({ path: `${out}/error-${name}.png` }).catch(() => {});
    throw error;
  }
}
await browser.close();

