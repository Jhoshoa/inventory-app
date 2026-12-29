// Videos de demostracion 9:16 (1080x1920), uno por seccion de la app, contra el stack LOCAL.
//
//   python3 promo/seed_demo.py --sales 14          # tienda demo con caja abierta
//   node promo/record-sections.mjs <carpeta> [seccion ...]
//
// Sin secciones graba todas en este orden (caja va al final porque cierra el dia):
//   inicio, ventas, productos, pedidos, equipo, vender, caja
// Cada video: portada de la seccion, la app en accion con textos arriba y un cierre corto.

import { OUTRO, launch, login, openStudio } from "./studio.mjs";

const out = process.argv[2];
if (!out) throw new Error("Uso: node promo/record-sections.mjs <carpeta> [seccion ...]");
const ORDER = ["inicio", "ventas", "productos", "pedidos", "equipo", "vender", "caja"];
const wanted = process.argv.slice(3).filter((a) => !a.startsWith("--"));

const intro = (num, title, sub, chips) => `
  <div class="kicker in1">Tu Tiendamiga · ${num}</div>
  <div class="big in1" style="font-size:44px">${title}</div>
  <div class="lead in2">${sub}</div>
  <div class="chips in3">${chips.map((c) => `<span>${c}</span>`).join("")}</div>`;

const money = (text) => Number(text.replace(/\./g, "").replace(",", "."));

const SCENES = {
  // ---------------------------------------------------------------------------------
  async inicio(s) {
    const { app, wait } = s;
    await s.loadApp("/dashboard");
    await s.start();
    await s.card(intro("01", "Inicio y<br><em>reportes</em>", "Cómo va tu negocio, de un vistazo.", ["Ventas del día", "Cómo te pagaron", "Más vendidos", "Alertas"]));
    await wait(2600);
    await s.caption("Inicio", "Tu día en<br>una pantalla", "Ventas, tickets y productos vendidos.");
    await s.hideCard();
    await wait(2400);
    await s.shot("inicio");
    await s.caption("Inicio", "Cómo te<br>pagaron hoy", "Efectivo, QR y tarjeta, por separado.");
    await s.scroll(330);
    await wait(1400);
    await s.caption("Alertas", "Lo que necesita<br>tu atención", "Lotes por vencer y stock bajo.");
    await s.scroll(300);
    await wait(1800);
    await s.shot("alertas");
    await s.caption("Inicio", "Compara con<br>otros días", "Hoy, últimos 7 días o el mes.");
    await s.scroll(-1200, { ms: 700 });
    await s.tap(app.getByText("7 días", { exact: true }).first(), { pause: 1800 });
    await s.hideFinger();

    await s.caption("Reportes", "Lo más vendido,<br>en orden", "Unidades y montos por producto.");
    await s.loadApp("/dashboard/reports");
    await wait(1200);
    await s.scroll(420);
    await wait(1800);
    await s.shot("reportes");
    await s.caption("Reportes", "Cierres y<br>movimientos", "Caja, stock y descargas en CSV.");
    await s.scroll(500);
    await wait(1200);
    await s.tap(app.getByRole("link", { name: /Movimientos de stock/ }), { pause: 2000 });
    await s.hideFinger();
    await s.shot("stock-movs");
  },

  // ---------------------------------------------------------------------------------
  async ventas(s) {
    const { app, wait } = s;
    await s.loadApp("/dashboard/sales");
    await s.start();
    await s.card(intro("02", "Historial de<br><em>ventas</em>", "Cada venta, con quién la hizo y cómo se pagó.", ["Filtros por fecha", "Recibo por WhatsApp", "Anular con motivo", "Exportar"]));
    await wait(2600);
    await s.caption("Ventas", "Todas tus<br>ventas del día", "Totales por método de pago arriba.");
    await s.hideCard();
    await wait(2200);
    await s.shot("lista");
    await s.caption("Ventas", "Filtra por<br>fecha o estado", "Hoy, ayer, 7 días o el rango que elijas.");
    await s.tap(app.getByText("7 días", { exact: true }).first(), { pause: 1300 });
    await s.tap(app.getByText("Hoy", { exact: true }).first(), { pause: 900 });
    await s.caption("Detalle", "Abre cualquier<br>venta", "Productos, pago, cajero y recibo.");
    await s.tap(app.getByText("Harina Blanca 1kg", { exact: true }).first(), { pause: 1500 });
    await s.shot("detalle");
    await s.caption("Anular", "¿Te equivocaste?<br>Anúlala", "Con un motivo, y el stock vuelve solo.");
    await s.tap(app.getByRole("button", { name: "Anular venta" }), { pause: 800 });
    await s.tap(app.getByRole("button", { name: "Error al cobrar" }), { pause: 700 });
    await s.shot("anular");
    await s.tap(app.getByRole("button", { name: "Anular venta" }).last(), { pause: 600 });
    await app.getByText("Anulada").first().waitFor();
    await s.hideFinger();
    await s.caption("Anular", "Queda anulada<br>en reportes", "Y en el cierre ves quién anuló cuánto.");
    await wait(2200);
    await s.shot("anulada");
  },

  // ---------------------------------------------------------------------------------
  async productos(s) {
    const { app, wait } = s;
    await s.loadApp("/dashboard/products");
    await s.start();
    await s.card(intro("03", "Productos<br>y <em>stock</em>", "Tu inventario al día, sin planillas.", ["Stock bajo", "Lotes y vencimientos", "Etiquetas QR", "Ajustes con motivo"]));
    await wait(2600);
    await s.caption("Productos", "Todo tu<br>inventario", "Precio, stock y categoría de cada uno.");
    await s.hideCard();
    await wait(2000);
    await s.caption("Productos", "Encuentra lo<br>que falta", "Un toque y ves el stock bajo.");
    await s.tap(app.getByRole("button", { name: /Stock bajo/ }), { pause: 1500 });
    await s.shot("stock-bajo");
    await s.caption("Reponer", "Llegó<br>mercadería", "Suma el stock en dos toques.");
    await s.tap(app.getByText("Aceite Vegetal 900ml", { exact: true }).first(), { pause: 1100 });
    await s.tap(app.getByRole("button", { name: /^Ajustar stock$/ }), { pause: 700 });
    await s.type(app.getByLabel(/Cantidad que entra/), "24", { clear: true });
    await wait(500);
    await s.type(app.getByLabel(/Razón/), "Compra al proveedor");
    await wait(600);
    await s.shot("ajuste");
    await s.tap(app.getByRole("button", { name: /^Agregar \d+ unidad/ }), { pause: 1400 });
    await s.hideFinger();
    await s.caption("Reponer", "De 3 a 27<br>unidades", "Y queda el movimiento registrado.");
    await wait(1800);
    await s.shot("repuesto");

    await s.caption("Nuevo", "Crea un producto<br>en segundos", "Mira cómo se verá al vender.");
    await s.loadApp("/dashboard/products/new");
    await s.type(app.getByLabel("Nombre", { exact: true }), "Chocolate en barra 100g");
    await wait(300);
    await s.type(app.getByLabel("Precio de venta"), "9", { clear: true });
    await s.type(app.getByLabel(/Costo/), "6,5", { clear: true });
    await s.type(app.getByLabel("Stock inicial"), "30", { clear: true });
    await s.type(app.getByLabel(/Avisar si baja/), "6", { clear: true });
    await s.scroll(600);
    await wait(900);
    await s.shot("nuevo");
    await s.tap(app.getByRole("button", { name: "Crear producto" }), { pause: 1600 });
    await s.hideFinger();
    await s.caption("Nuevo", "Listo para<br>vender", "Con su código QR para escanear.");
    await wait(2000);
    await s.shot("creado");
  },

  // ---------------------------------------------------------------------------------
  async pedidos(s) {
    const { app, wait } = s;
    await s.loadApp("/t/minimarket-dona-rosa");
    await s.start();
    await s.card(intro("04", "Catálogo y<br><em>pedidos</em>", "Tu tienda en línea, gratis, con tu propio link.", ["Link para compartir", "Pedido por WhatsApp", "Sin comisiones", "Cobras en Vender"]));
    await wait(2600);
    await s.caption("Tu cliente", "Ve tu catálogo<br>en su celular", "Busca, elige y arma su pedido.");
    await s.hideCard();
    await wait(1600);
    await s.type(app.getByPlaceholder(/Buscar producto/), "queso");
    await wait(900);
    await s.tap(app.getByRole("button", { name: /Agregar Queso Fresco 500g al pedido/ }), { pause: 500 });
    await s.type(app.getByPlaceholder(/Buscar producto/), "", { clear: true });
    await wait(700);
    await s.tap(app.getByRole("button", { name: /Agregar Café Molido 250g al pedido/ }), { pause: 400 });
    await s.tap(app.getByRole("button", { name: /Agregar Pan Marraqueta al pedido/ }), { pause: 300 });
    await s.tap(app.getByRole("button", { name: /Agregar otro Pan Marraqueta/ }), { pause: 300 });
    await s.tap(app.getByRole("button", { name: /Agregar otro Pan Marraqueta/ }), { pause: 300 });
    await s.tap(app.getByRole("button", { name: /Agregar otro Pan Marraqueta/ }), { pause: 600 });
    await s.shot("catalogo");
    await s.caption("Tu cliente", "Deja su nombre<br>y WhatsApp", "Y ve el mensaje que te llegará.");
    await s.tap(app.getByRole("button", { name: /Ver pedido/ }), { pause: 800 });
    await s.type(app.getByPlaceholder(/sepa quien pide/).filter({ visible: true }).first(), "María López");
    await s.type(app.getByPlaceholder("70012345").filter({ visible: true }).first(), "76543210");
    await s.scroll(260);
    await wait(900);
    await s.shot("boleta");
    await s.tap(app.getByRole("button", { name: "Enviar pedido" }).filter({ visible: true }).first(), { pause: 600 });
    await app.getByText("Enviar pedido por WhatsApp").filter({ visible: true }).first().waitFor();
    await s.hideFinger();
    await s.caption("Tu cliente", "¡Pedido<br>enviado!", "También puede mandarlo por WhatsApp.");
    await wait(2200);
    await s.shot("enviado");

    await s.caption("Tu tienda", "Te llega<br>al instante", "Pendientes, contactados y cerrados.");
    await s.loadApp("/dashboard/solicitudes");
    await wait(1600);
    await s.shot("pedidos");
    await s.tap(app.getByText("María López").first(), { pause: 1400 });
    await s.caption("Tu tienda", "Escríbele o<br>cóbralo directo", "El pedido pasa armado a Vender.");
    await wait(900);
    await s.tap(app.getByText("Contactado", { exact: true }).last(), { pause: 900 });
    await s.tap(app.getByRole("link", { name: "Cobrar en Vender" }).or(app.getByRole("button", { name: "Cobrar en Vender" })), { pause: 1800 });
    await s.hideFinger();
    await s.shot("a-vender");
    await s.caption("Tu tienda", "Listo para<br>cobrar", "Sin volver a escribir nada.");
    await wait(1600);
  },

  // ---------------------------------------------------------------------------------
  async equipo(s) {
    const { app, wait } = s;
    await s.loadApp("/dashboard/settings");
    await s.start();
    await s.card(intro("05", "Tu equipo y<br><em>tu tienda</em>", "Suma cajeros y decide qué puede hacer cada uno.", ["Roles", "Permisos", "Catálogo", "Precios"]));
    await wait(2600);
    await s.caption("Configuración", "Todo en<br>un lugar", "Tienda, precios, catálogo y equipo.");
    await s.hideCard();
    await wait(2000);
    await s.shot("config");
    await s.caption("Equipo", "Invita a tu<br>cajero", "Le llega un correo para entrar.");
    await s.tap(app.getByRole("link", { name: /Usuarios y permisos/ }), { pause: 1200 });
    await s.tap(app.getByRole("button", { name: "Invitar persona" }), { pause: 700 });
    await s.type(app.getByLabel("Correo electrónico"), "carlos@tienda-demo.test");
    await wait(500);
    await s.shot("invitar");
    await s.tap(app.getByRole("button", { name: "Enviar invitación" }), { pause: 900 });
    await s.hideFinger();
    await app.getByText(/Invitación enviada/).first().waitFor();
    await wait(900);
    await s.loadApp("/dashboard/settings/usuarios");
    await s.caption("Equipo", "Cada uno con<br>su rol", "El cajero vende; la caja y los precios, tú.");
    await wait(1800);
    await s.shot("invitado");
    await s.caption("Permisos", "Tú decides<br>qué puede hacer", "Por ejemplo, anular sus propias ventas.");
    await s.scroll(380);
    await wait(900);
    await s.tap(app.getByRole("switch").first().or(app.getByRole("checkbox").first()), { pause: 1600 });
    await s.hideFinger();
    await s.shot("permiso");

    await s.caption("Catálogo", "Tu catálogo,<br>a tu estilo", "Plantilla, destacados y horario.");
    await s.loadApp("/dashboard/settings/catalogo");
    await wait(1400);
    await s.scroll(500);
    await wait(1600);
    await s.shot("catalogo");
  },

  // ---------------------------------------------------------------------------------
  async vender(s) {
    const { app, wait } = s;
    await s.loadApp("/dashboard/pos");
    await s.start();
    await s.card(intro("06", "Vender<br><em>rápido</em>", "Un punto de venta pensado para el celular.", ["Más vendidos", "Busca o escanea", "Cambio al instante", "Funciona sin internet"]));
    await wait(2600);
    await s.caption("Vender", "Lo más vendido,<br>a un toque", "Toca para agregar al carrito.");
    await s.hideCard();
    await wait(1200);
    for (let i = 0; i < 4; i++) await s.tap(app.getByRole("button", { name: /Pan Marraqueta, agregar/ }), { pause: 230 });
    await s.tap(app.getByRole("button", { name: /Leche Entera 1 Litro, agregar|Agua Sin Gas 2 Litros, agregar/ }).first(), { pause: 500 });
    await s.caption("Vender", "Busca sin<br>tildes ni apuro", "O escanea el QR con la cámara.");
    await s.type(app.getByPlaceholder("Buscar o escanear"), "yogur");
    await wait(700);
    await s.tap(app.getByRole("button", { name: /Yogur Frutilla 1 Litro, agregar/ }), { pause: 700 });
    await s.shot("buscar");
    await s.caption("Carrito", "Revisa y<br>ajusta", "Cambia cantidades o quita productos.");
    await s.tap(app.getByRole("button", { name: /Ver venta/ }), { pause: 900 });
    await s.tap(app.getByRole("button", { name: /Uno más de Yogur Frutilla/ }), { pause: 700 });
    await s.shot("carrito");
    await s.caption("Cobrar", "Te da el<br>cambio exacto", "Toca cuánto te pagaron.");
    await s.tap(app.getByRole("button", { name: /Ir a cobrar/ }), { pause: 800 });
    await s.tap(app.getByRole("button", { name: "50", exact: true }), { pause: 1600 });
    await s.shot("cambio");
    await s.tap(app.getByRole("button", { name: /Confirmar venta/ }), { pause: 300 });
    await app.getByText("Venta registrada").waitFor();
    await s.hideFinger();
    await s.caption("Listo", "Venta<br>registrada", "Stock descontado y recibo listo.");
    await wait(2300);
    await s.shot("venta");
  },

  // ---------------------------------------------------------------------------------
  async caja(s) {
    const { app, wait } = s;
    await s.loadApp("/dashboard/caja");
    await s.start();
    await s.card(intro("07", "Caja y<br><em>cierre</em>", "Sabes cuánto debería haber, siempre.", ["Apertura", "Gastos y retiros", "Cierre con conteo", "Reporte del día"]));
    await wait(2600);
    await s.caption("Caja", "Tu caja,<br>en vivo", "Apertura + ventas en efectivo − salidas.");
    await s.hideCard();
    await wait(2200);
    await s.shot("caja");
    await s.caption("Gastos", "Anota cada<br>gasto", "Pagos al proveedor, retiros, depósitos.");
    await s.tap(app.getByRole("button", { name: "Salida o gasto" }), { pause: 700 });
    await s.type(app.getByLabel(/Monto/), "45");
    await s.type(app.getByLabel(/Nota/), "Pago de pan al proveedor");
    await wait(500);
    await s.shot("gasto");
    await s.tap(app.getByRole("button", { name: "Registrar salida" }), { pause: 1300 });
    await s.hideFinger();
    await s.caption("Gastos", "Se descuenta<br>de la caja", "Y queda en los movimientos de hoy.");
    await s.scroll(380);
    await wait(1700);
    await s.scroll(-600, { ms: 600 });

    await s.caption("Cierre", "Cuenta el<br>efectivo", "Te dice cuánto debería haber.");
    await s.tap(app.getByRole("button", { name: /^Cerrar caja$/ }).first(), { pause: 900 });
    const sheet = await app.locator("body").innerText();
    const expected = money([...sheet.matchAll(/Debería haber\s*Bs\s*([\d.,]+)\s*Diferencia/g)].at(-1)[1]);
    // Faltan Bs 2: el cierre muestra la diferencia en rojo antes de confirmar.
    const counted = (expected - 2).toFixed(2).replace(".", ",").replace(/,00$/, "");
    await s.type(app.getByLabel(/Efectivo contado/), counted);
    await wait(900);
    await s.caption("Cierre", "Y te muestra<br>la diferencia", "Para que nada se pierda en el camino.");
    await wait(1600);
    await s.shot("cierre");
    await s.tap(app.getByRole("button", { name: /^Cerrar caja$/ }).last(), { pause: 600 });
    await s.hideFinger();
    await s.caption("Cierre", "Día cerrado,<br>reporte guardado", "Lo encuentras en Reportes › Cierres.");
    await wait(2400);
    await s.shot("cerrada");
  },
};

const browser = await launch();
const state = await login(browser);
const results = [];
for (const name of ORDER.filter((n) => !wanted.length || wanted.includes(n))) {
  const s = await openStudio(browser, state, out, name);
  await s.card("");
  try {
    await SCENES[name](s);
    await s.card(OUTRO);
    await s.wait(3000);
    results.push(await s.finish(`tiendamiga-${String(ORDER.indexOf(name) + 1).padStart(2, "0")}-${name}-9x16.webm`));
  } catch (error) {
    await s.page.screenshot({ path: `${out}/error-${name}.png` }).catch(() => {});
    throw error;
  }
  console.log(JSON.stringify(results.at(-1)));
}
await browser.close();
