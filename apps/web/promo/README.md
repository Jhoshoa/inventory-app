# Videos 9:16: promo y demostraciones por sección

Graba la app real en un celular dibujado sobre el fondo de marca, con textos arriba,
listo para TikTok, Reels, Shorts o para mostrar en una demo (1080×1920, 30 fps, WebM).
Todo corre contra el stack **local** (`docker-compose.local.yml`) y la tienda demo
"Minimarket Doña Rosa". Nunca contra producción.

## Grabar

```bash
cd apps/web
python3 promo/new_demo_account.py rosa@tienda-demo.test   # tienda demo limpia (opcional)
python3 promo/seed_demo.py --sales 14 --order             # productos, ventas, un pedido y caja abierta
node promo/record-sections.mjs promo/output/secciones     # los 7 videos por sección (cierra la caja)
python3 promo/seed_demo.py                                # reabre la caja
node promo/record.mjs promo/output                        # promo completa, unos 42 s
python3 promo/seed_demo.py
node promo/record.mjs promo/output --app-only             # promo sin portada ni cierre
```

- Una sola sección: `node promo/record-sections.mjs promo/output/secciones vender caja`.
- Cada grabación cambia datos (anula una venta, repone stock, crea un producto, envía un
  pedido, cierra la caja). Para regrabar todo igual, empezar con `new_demo_account.py`:
  libera el link del catálogo de la tienda anterior y guarda sus datos en
  `demo-account-old-*.local.json`.
- La cuenta demo está en `promo/demo-account.local.json` (no se versiona).
- Playwright necesita Chromium: `node_modules/.bin/playwright install chromium`.
- `studio.mjs` tiene el escenario común (celular, textos, dedo, portadas y codificación);
  los guiones están en `record.mjs` y `record-sections.mjs`.
- `promo/explore.mjs` saca capturas de cualquier recorrido, para planear tomas nuevas.

## Videos por sección

Cada uno abre con una portada de la sección, muestra la app en acción y cierra con
"Prueba gratis 30 días".

| Video | Qué muestra |
|---|---|
| 01 Inicio y reportes | Ventas del día, cómo te pagaron, alertas de vencimiento y stock bajo, 7 días, más vendidos, movimientos de stock |
| 02 Ventas | Historial con filtros, detalle de una venta, anularla con motivo |
| 03 Productos | Filtro de stock bajo, reponer stock con motivo, crear un producto |
| 04 Pedidos | El cliente arma su pedido en el catálogo en línea, la tienda lo recibe, lo marca contactado y lo cobra en Vender |
| 05 Equipo | Configuración, invitar a un cajero, permisos, catálogo público |
| 06 Vender | Más vendidos, búsqueda, carrito, cobro en efectivo con cambio |
| 07 Caja | Caja en vivo, registrar un gasto, cierre con conteo y diferencia, reporte del día |

## Guion (versión completa)

| Segundos | Pantalla | Texto |
|---|---|---|
| 0–3 | Portada | ¿Todavía anotas tus ventas en un cuaderno? |
| 3–5 | Inicio | Mira cuánto vendiste hoy |
| 5–13 | Vender | Vende en segundos |
| 13–17 | Cobrar → venta registrada | Efectivo, QR o tarjeta / Venta registrada |
| 17–20 | Productos, stock bajo | Te avisa antes de que te falte |
| 20–24 | Catálogo en línea | Tus clientes te piden en línea |
| 24–34 | Cierre de caja | Cierra caja sin sorpresas / Caja cuadrada |
| 34–38 | Cierre con llamado | Prueba gratis 30 días · tutiendamiga.digital |

## Tomas de Higgsfield para combinar con `--app-only`

Generar en 9:16, 720p, 5 s y sin audio (la música se pone en TikTok o CapCut). Primero un
borrador barato; solo se termina la toma que funcione.

1. **Gancho (0–3 s).** *"Vertical 9:16 handheld shot inside a small neighborhood grocery
   store in La Paz, Bolivia. A middle-aged shop owner behind the counter flips through a
   messy paper notebook full of crossed-out numbers, looking stressed, while customers wait
   in line. Warm afternoon light, realistic, shallow depth of field, slow push-in."*
   Texto encima: "¿Todavía anotas tus ventas en un cuaderno?"
2. **Alivio (después de la caja).** *"Vertical 9:16 shot, same small grocery store at closing
   time. The shop owner smiles and relaxes, holding a smartphone, the counter is tidy, soft
   warm light, realistic, gentle slow motion."* Texto encima: "Caja cuadrada. Día cerrado."
3. **Opcional, transición.** *"Close-up vertical 9:16 of a hand tapping a smartphone screen on
   a shop counter, products softly blurred in the background, realistic, natural light."*
   No mostrar la pantalla de cerca: la IA inventa la interfaz.

Montaje sugerido (unos 30 s): toma 1 → video `--app-only` desde "Vender" hasta "Caja
cuadrada" → toma 2 → los últimos 4 s del video completo (llamado a la acción).

## Al publicar

- Subir el `.webm` tal cual (TikTok y CapCut lo aceptan) o exportarlo a MP4 desde CapCut.
- Música: un sonido en tendencia desde la app de TikTok, a volumen bajo.
- Texto sugerido: "Así se ve vender, controlar tu stock y cerrar caja desde el celular.
  Prueba Tu Tiendamiga gratis 30 días, sin tarjeta 👉 tutiendamiga.digital"
  #emprendimiento #tienda #minimarket #bolivia #lapaz #negocio #inventario
