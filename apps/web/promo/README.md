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
| 08 Escaneo | La cámara lee el QR de una etiqueta y suma el producto; lector USB (código + Enter); cobro con QR |
| 09 Etiquetas | Elegir productos y cantidades, tamaño de hoja y etiqueta, vista previa lista para imprimir |
| 10 Sin internet | Se corta la conexión, se sigue vendiendo, "2 por enviar", vuelve internet y se envían solas |
| 11 Sucursales | Agregar una sucursal, transferir mercadería, cambiar de sucursal y confirmar la recepción |

Los videos 08 a 11 los graba `record-extra.mjs` (ver su cabecera):

```bash
python3 promo/seed_demo.py
node promo/fake-camera.mjs DR00011 "Gaseosa Cola 2 Litros" "Bs 12,00" promo/output/fake-camera.y4m
node promo/record-extra.mjs promo/output/secciones            # o: escaneo etiquetas sinred sucursales
```

- **Escaneo:** Chromium usa como cámara el video de `fake-camera.mjs`: una etiqueta con el QR
  del producto que empieza desenfocada y se acerca. El escáner real de la app (ZXing) la lee.
- **Sin internet:** `context.setOffline(true)` en plena venta, sin recargar la página.
- **Sucursales:** la tienda necesita Multi-sucursal (Plataforma › Tiendas › Funciones; en local
  basta una fila manual en `store_features` con límite de 10). Cada corrida crea la primera
  ciudad de ejemplo que falte (El Alto, Cochabamba, Santa Cruz…), para que se vea el alta.

## Videos por rubro (con tomas de Higgsfield)

Un video por tipo de negocio, pensado para el mercado boliviano: tienda de barrio (la
casera), supermercado, farmacia, ferretería y librería. Todo sale de `verticals.json`:
la tienda demo de cada rubro con sus productos, el guion de la app y las dos tomas de
Higgsfield (gancho y cierre) con su texto encima.

```bash
cd apps/web
python3 promo/new_demo_account.py farmacia@tienda-demo.test --profile farmacia   # una vez por rubro
python3 promo/seed_demo.py --profile farmacia --sales 10                          # también reabre la caja
PROMO_PROFILE=farmacia node promo/record-vertical.mjs promo/output/rubros/farmacia               # solo la app
python3 promo/seed_demo.py --profile farmacia
PROMO_PROFILE=farmacia node promo/record-vertical.mjs promo/output/rubros/farmacia --standalone  # con portada y cierre, sin Higgsfield
python3 promo/higgsfield_shots.py              # qué tomas faltan, con modelo, prompt y nombre de archivo
python3 promo/assemble.py farmacia             # MP4 final: toma → app → toma → llamado
```

- **Tomas de Higgsfield:** `higgsfield_shots.py --json` da cada pedido completo (MAGI-2,
  9:16, 5 s, 1080p, sin audio). Se genera con el conector completo de Higgsfield o en
  higgsfield.ai y el MP4 se guarda con el nombre que indica, por ejemplo
  `promo/output/rubros/farmacia/farmacia-hook.mp4`.
- **Sin tomas todavía:** `assemble.py` pone un marcador con la escena descrita, para
  revisar el armado antes de gastar créditos.
- **El video final:** `tiendamiga-<rubro>-9x16.mp4` (H.264, sin audio; la música se pone
  en TikTok o CapCut). Unos 40 s.
- **ffmpeg:** `assemble.py` necesita un ffmpeg completo: `pip install imageio-ffmpeg` o el
  del sistema. El de Playwright no lee MP4.
- **Las tomas no muestran la pantalla del celular de cerca:** la IA inventa la interfaz.
  La app real la pone la grabación.
- **Nuevo rubro:** se agrega una entrada en `verticals.json` (tienda, productos, guion,
  tomas) y se corren los mismos comandos con `--profile <rubro>`.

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

Generar en 9:16, 1080p, 5 s y sin audio con MAGI-2 (12,5 créditos por toma) (la música se pone en TikTok o CapCut). Primero un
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
