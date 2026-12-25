# Plan: país, moneda y zona horaria por negocio ("Internacional")

Estado: **hecho** — I1, I2 e I3 (2026-12-25, §12). Deploy: `docs/internacional/DEPLOY.md`. Se empezó al terminar la Fase 6 de
`docs/negocio-sucursales/PLAN.md`. Escrito el 2026-12-24.

## 1. Objetivo

Que un negocio fuera de Bolivia (Chile, Perú, Brasil, …) use la app con **su moneda, su
formato de números, su zona horaria y su prefijo de teléfono**, sin que las 2 tiendas en
producción noten ningún cambio.

No es objetivo: vender en varias monedas a la vez, convertir montos entre monedas,
facturación electrónica de cada país ni traducir la app a otros idiomas (ver §10).

## 2. Cómo está hoy (2026-12-24)

| Qué | Dónde | Estado |
|---|---|---|
| Horas guardadas | todas las columnas `DateTime(timezone=True)`, `datetime.now(UTC)` | ✅ UTC, correcto para cualquier país |
| Zona horaria del negocio | `stores.timezone` (default `America/La_Paz`) | ✅ la usan Reportes, la caja y las descargas (PR #46) |
| Zona elegible al registrarse o en Configuración | — | ❌ todas quedan en La Paz |
| Moneda del negocio | — | ❌ no existe; todo es Bs |
| Formato de montos en la web | `apps/web/src/lib/format/currency.ts`: `Intl.NumberFormat("es-BO", {currency: "BOB"})` fijo, 157 usos | ⚠️ un solo lugar que cambiar |
| "Bs" escrito a mano en la web | ~22 archivos de la tienda (POS, productos, etiquetas, caja, catálogo, recibo, descuentos) | ❌ |
| `es-BO` fijo en formatos de número y fecha | ~20 archivos (`lib/format/datetime.ts`, reportes, ventas, POS, productos, importar CSV) | ❌ |
| Backend | `Price.currency = "Bs"`, mensaje de `discount_engine.py` ("Bs.") | ❌ |
| Móvil | `apps/mobile/app/(main)/dashboard/index.tsx` ("Bs 0") | ❌ |
| Tipo de cambio | `exchange_rates` (dólar en Bolivia, global), en el tablero (`HomeOverview`) | ⚠️ solo tiene sentido en Bolivia |
| Teléfono | `lib/format/phone.ts`, `domain/value_objects/phone.py`: +591 por defecto | ⚠️ ya acepta internacional (migración 035) |
| "NIT" | recibo (`SaleReceipt`), pedir pago | ⚠️ nombre boliviano del documento fiscal |
| Lo que la plataforma cobra a las tiendas | `plans.currency`, `billing_payments.currency` (BOB) y pantallas de Plataforma | ✅ es otro tema: **no se toca** |

## 3. Decisiones

- **D-I1. Una moneda por negocio.** No por sucursal ni por venta. Todas las sucursales de
  un negocio cobran en la misma moneda.
- **D-I2. Los montos no llevan moneda por fila.** Ventas, productos, caja y pedidos siguen
  siendo `Numeric(12,2)` sin columna de moneda: la moneda es la del negocio. Evita migrar
  tablas grandes y cambiar la sincronización.
- **D-I3. La moneda se bloquea con la primera venta.** Antes se puede cambiar libremente;
  después, no (el backend responde 409 y la pantalla explica por qué). Cambiarla
  reinterpretaría todo el historial ("100 Bs" pasaría a leerse "100 CLP"). Si un negocio
  de verdad cambia de moneda, es un negocio nuevo (o un caso de soporte manual).
- **D-I4. País, moneda, zona y formato se eligen juntos.** El país sugiere los demás
  (tabla en código, §4.3), y se pueden ajustar (p. ej. un negocio en Perú que trabaja en
  USD).
- **D-I5. Sin conversión.** Los reportes salen en la moneda del negocio. El tipo de cambio
  Bolivia/dólar solo se muestra a negocios en `BOB`.
- **D-I6. Decimales de cada moneda.** Se muestran con los decimales de la moneda
  (`Intl.NumberFormat` lo sabe: CLP 0, BOB 2). En la base se sigue guardando con 2
  decimales; para monedas sin centavos la web no deja escribirlos y el backend los
  rechaza (`amount % 1 != 0` → 422), así no aparecen centavos fantasma.
- **D-I7. El español no cambia.** Los textos siguen en español; solo cambian formatos,
  moneda y palabras que dependen del país (NIT → "Documento fiscal" con nombre por país).

## 4. Datos

### 4.1 Migración `0xx_store_locale` (una sola, idempotente, con bajada)

```text
stores.country   VARCHAR(2)  NOT NULL DEFAULT 'BO'   -- ISO 3166-1 alfa-2
stores.currency  VARCHAR(3)  NOT NULL DEFAULT 'BOB'  -- ISO 4217
stores.locale    VARCHAR(10) NOT NULL DEFAULT 'es-BO' -- BCP 47, para formatos
```

- Las 2 tiendas en producción quedan `BO` / `BOB` / `es-BO` / `America/La_Paz` por el
  default: nada cambia para ellas.
- `CHECK` de formato (`country ~ '^[A-Z]{2}$'`, `currency ~ '^[A-Z]{3}$'`); la lista de
  valores permitidos vive en código (§4.3), no en la base, para no migrar al sumar países.
- Sin índices nuevos.

### 4.2 Entidad y DTOs

- `Store`: `country`, `currency`, `locale` (ya tiene `timezone`).
- `Price.currency`: deja de tener default `"Bs"`; quien crea un `Price` pasa la del negocio
  (o se quita el campo si no se usa para nada más que el texto).

### 4.3 Catálogo de países (código, no base)

`apps/backend/src/domain/entities/countries.py` (y su espejo en la web):

| País | Moneda | Locale | Zona por defecto | Prefijo | Documento fiscal |
|---|---|---|---|---|---|
| BO | BOB | es-BO | America/La_Paz | +591 | NIT |
| PE | PEN | es-PE | America/Lima | +51 | RUC |
| CL | CLP | es-CL | America/Santiago | +56 | RUT |
| AR | ARS | es-AR | America/Argentina/Buenos_Aires | +54 | CUIT |
| PY | PYG | es-PY | America/Asuncion | +595 | RUC |
| CO | COP | es-CO | America/Bogota | +57 | NIT |
| EC | USD | es-EC | America/Guayaquil | +593 | RUC |
| MX | MXN | es-MX | America/Mexico_City | +52 | RFC |
| BR | BRL | pt-BR | America/Sao_Paulo | +55 | CNPJ |

Se empieza con los que se vayan a vender de verdad; sumar uno es agregar una fila.
Países con varias zonas (BR, MX, AR, CL) eligen la zona en un desplegable.

## 5. Backend

- **Sesión** (`session_payload` / login / renovar): `currency`, `locale`, `country`. La web
  y el móvil formatean con eso.
- **Catálogo público** (`PublicStorefrontDTO`): `currency`, `locale`, `phone_prefix`.
- **Sincronización del móvil**: el pull de la tienda trae `currency`/`locale` para que el
  celular formatee offline.
- **`PATCH /stores/me`** (o el endpoint de Configuración → Negocio): acepta `country`,
  `currency`, `locale`, `timezone`. Valida contra el catálogo (§4.3) y `zoneinfo`.
  `currency` distinta con ventas existentes → 409 "La moneda no se puede cambiar después
  de la primera venta." El cambio de zona horaria sí se permite (solo mueve dónde cae
  cada día en los reportes) y queda en la auditoría.
- **Registro** (`register_store_owner.py`): acepta `country` opcional (default `BO`) y
  rellena moneda, locale y zona del catálogo.
- **Textos con monto** (`discount_engine.py` y cualquier otro error o correo con "Bs"):
  un helper `format_money(amount, store)` con `babel` o una tabla simple de símbolos.
- **Decimales** (D-I6): validación de montos en ventas, productos, caja y descuentos
  según la moneda.
- **Tipo de cambio**: el tablero devuelve `exchange_rates` solo si `currency == "BOB"`.
- **Capacidades**: agregar "País y moneda" a `capabilities.py` (AGENTS.md). No es opcional
  por plan, así que no va en `features.CATALOG`.

## 6. Web

- **`formatCurrency`** pasa a leer moneda y locale de un contexto (`StoreLocaleProvider`
  alimentado por la sesión; en el servidor, de la cookie de sesión). Firma igual
  (`formatCurrency(value)`), así los 157 usos no cambian. Default `BOB`/`es-BO` si falta
  (sesiones viejas en cookies).
- Variantes que hoy se arman a mano con "Bs" (montos sin símbolo, símbolo chico del
  sticker, etiquetas, recibo) salen de un helper `currencyParts(value)` (símbolo + número
  con `formatToParts`).
- **Reemplazar los "Bs" fijos** de los ~22 archivos de la tienda (§2). Las pantallas de
  Plataforma (lo que se cobra a las tiendas) quedan en Bs.
- **`es-BO` fijo** en formatos de número y fecha → `locale` de la sesión
  (`lib/format/datetime.ts` y los ~20 archivos de §2). Las fechas siguen mostrando la hora
  del navegador.
- **Entrada de montos** (`parseMoney`): acepta los separadores del locale y no deja
  decimales en monedas sin centavos.
- **Importar productos CSV**: lee números con el locale del negocio.
- **Catálogo público**: moneda y prefijo de teléfono de la tienda (no de quien mira).
- **Configuración → Negocio → "País y moneda"**: país, moneda, zona horaria (con la hora
  actual de ejemplo "Hoy en tu negocio son las 21:15") y vista previa de un monto
  ("Bs 1.250,00" / "$1.250"). Moneda bloqueada con ventas, con el motivo. Solo el dueño.
- **Registro**: selector de país (default Bolivia), que sugiere el resto.
- **Teléfonos**: prefijo por defecto del país del negocio.
- **"NIT"**: el nombre del documento fiscal del país (recibo, pedir pago).
- **Tablero**: el tipo de cambio solo con `BOB`.

## 7. Móvil

- Guardar `currency`/`locale` en la sesión offline y usar un `formatCurrency` igual al
  de la web (idealmente compartido).
- Reemplazar "Bs 0" del tablero.

## 8. Fases (un PR cada una)

| Fase | Qué | Migración |
|---|---|---|
| **I1** ✅ | Columnas en `stores`, catálogo de países, sesión y catálogo público devuelven moneda/locale, `PATCH` con bloqueo por ventas, Configuración → "País y moneda", zona horaria editable. Nada se formatea distinto todavía. | Sí |
| **I2** ✅ | Web: `formatCurrency` con contexto, `currencyParts`, reemplazo de los "Bs" y `es-BO` fijos, entrada de montos y decimales, catálogo público. | No |
| **I3** ✅ | Backend (textos con monto, validación de decimales —también al importar CSV—, tipo de cambio solo BOB), registro con país, documento fiscal, **horas en la zona del negocio en la web** (movido desde I2, §12.2), móvil. | No |

Cada fase se despliega sola. Hasta I3 nadie puede registrarse con otro país, así que en
producción todo sigue en Bolivia mientras se avanza.

## 9. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Cambiar la moneda reinterpreta el historial | D-I3: bloqueo con la primera venta, en el backend (no solo en la UI), con prueba |
| Se escapa un "Bs" fijo en código nuevo | Regla en `AGENTS.md` desde ya; en I2 una prueba que busca `Bs` / `es-BO` / `BOB` fuera de `lib/format` y Plataforma |
| Sesiones viejas sin `currency` en la cookie | Default `BOB`/`es-BO` en la web y el móvil |
| Centavos en monedas que no los usan (CLP, PYG) | D-I6: la web no los deja escribir y el backend los rechaza |
| Montos grandes (PYG, COP: millones) | `Numeric(12,2)` aguanta 10 dígitos enteros; revisar con PYG antes de abrir Paraguay (un producto de 50.000.000 PYG pasa, un total diario de 10.000.000.000 no). Si hace falta, `Numeric(16,2)` en una migración aparte |
| Cambiar la zona horaria mueve ventas entre días en los reportes | Se permite (es correcto), con aviso en la pantalla y auditoría |
| Hidratación SSR/cliente con formatos distintos | El locale sale de la cookie de sesión en ambos lados, nunca del navegador |
| Las 2 tiendas en producción | Defaults `BO/BOB/es-BO`; pruebas de "sin cambios" en cada fase (como en sucursales) |

## 10. Fuera de alcance (para después, si se vende afuera)

- Facturación electrónica de cada país (SIN, SII, SUNAT, …).
- Medios de pago por país (QR boliviano, Pix, Yape, …).
- Impuestos incluidos/separados por país.
- Traducción a otros idiomas (pt-BR).
- Textos legales por país (términos y privacidad hoy son de Bolivia).
- Cobrar a las tiendas en otra moneda (Plataforma/planes ya tienen `currency`, falta la
  pasarela).

## 11. Pruebas

- Backend: migración en Postgres (subir/bajar, defaults en filas existentes); `PATCH` con
  y sin ventas (409); validación contra el catálogo y `zoneinfo`; sesión y catálogo
  público con `currency`/`locale`; decimales por moneda; tipo de cambio solo BOB; registro
  con y sin país.
- Web: `formatCurrency`/`currencyParts` con BOB, CLP, PEN, BRL; `parseMoney` por locale;
  Configuración con moneda bloqueada; prueba que busca "Bs" fijo.
- App local: un negocio en Chile (CLP, Santiago) vende, cierra caja y descarga CSV; el
  catálogo muestra pesos y +56; una tienda boliviana no cambia en nada.
- Producción (solo lectura): `select country, currency, locale, timezone, count(*) from
  stores group by 1,2,3,4;` → `BO|BOB|es-BO|America/La_Paz|2`.

## 12. Hecho

### 12.1 I1 (2026-12-25): país, moneda y zona de cada negocio

**Nada se ve distinto en una tienda boliviana**: las existentes quedan `BO` / `BOB` /
`es-BO` / `America/La_Paz` y los montos se siguen formateando como siempre (eso es I2).

- **Migración 070** (`stores.country`, `currency`, `locale`, con default boliviano; `CHECK`
  de formato en Postgres; sin reescribir la tabla; se repite y se baja). Ensayada con el
  backup de producción: 068 → 070 en ~0.8 s y la vuelta atrás a 069, todo cuadra.
- **Catálogo** `domain/entities/countries.py`: BO, PE, CL, AR, PY, CO, EC, MX, BR con su
  moneda, formato, zonas, prefijo y documento fiscal. La moneda es la del país o el dólar.
- **`GET/PATCH /store/locale`** (solo el dueño, `store.manage`), aparte de `PATCH /store`:
  - valida país, moneda y zona juntos (y la zona con `zoneinfo`);
  - **la moneda queda fija al abrir la primera caja** (o si hay ventas). Cambió respecto al
    plan ("primera venta"): toda venta, también la sin conexión, necesita una caja abierta,
    así que las ventas guardadas en un celular sin internet también quedan cubiertas;
  - **la zona no se cambia con la caja abierta** (el día de esa caja se calculó con la zona
    anterior); con la caja cerrada sí;
  - bloquea la fila de la tienda mientras revisa: abrir la primera caja escribe esa misma
    fila, así un cambio de moneda y la primera caja no se cruzan;
  - escribe solo esas 4 columnas (no pisa otro guardado de Configuración) y deja
    `store.locale_changed` en el log con quién y qué. No hay tabla de auditoría de la
    tienda; si hace falta, va aparte.
- **Sesión** (login, renovar, Google, cambiar de tienda, aceptar invitación): `country`,
  `currency`, `locale`, `timezone`, `currency_decimals`, `phone_prefix`, `tax_id_label`.
  El móvil los guarda con la sesión: no hizo falta tocar la sincronización (§5 decía que
  el pull los traería).
- **Catálogo público**: `currency`, `locale`, `phone_prefix` de la tienda.
- **Web**: Configuración → **País y moneda** (vista previa de un monto y de la hora del
  negocio, moneda y zona bloqueadas con el motivo). Al guardar se actualiza la cookie de
  sesión. La sesión de la web lee estos campos con Bolivia por defecto campo por campo
  (`lib/format/storeLocale.ts`), así una cookie vieja o un valor raro nunca rompe los
  montos. "Datos de la tienda" muestra la zona y dice dónde cambiarla.
- **Capacidad** "País y moneda" en `capabilities.py`.
- **Probado**: SQLite y Postgres completos; la 070 contra Postgres real; la app local
  (una tienda pasa a Chile, la vista previa dice `$1.250` y 11:34 en Santiago; al abrir
  la caja, moneda y zona quedan bloqueadas); las tiendas locales existentes quedaron en
  Bolivia.
- **Producción, después del deploy (solo lectura):**
  `select country, currency, locale, timezone, count(*) from stores group by 1,2,3,4;` →
  `BO|BOB|es-BO|America/La_Paz|2`.

### 12.2 I2 (2026-12-25): la web muestra y lee montos en la moneda del negocio

**Una tienda boliviana se ve igual que antes**: una prueba compara `storeFormat(BOLIVIA)`
con el formateo de siempre, y la app local con una tienda boliviana muestra lo mismo
(`Bs 14,50`, `0,00`, "hasta 2 decimales", billetes 10/20 y montos rápidos 50/100/200).

- **`lib/format/storeFormat.ts`**: los formatos de un negocio (`formatCurrency`,
  `currencyParts`, `formatAmount`, `currencySymbol`, `moneyPlaceholder`, `parseMoney`,
  `toMoneyInput`, `formatCurrencyText` para WhatsApp). Siempre se pasa el negocio: en el
  servidor `storeFormat(session.storeLocale)` (o `getSessionStoreFormat()` en server
  actions) y en componentes cliente `useStoreFormat()` (`StoreFormatProvider` en el layout
  del panel y en el del catálogo). **No hay variable global**: el servidor arma páginas de
  varios negocios a la vez. `lib/format/currency.ts` queda como el formato boliviano de
  Plataforma (lo que se cobra a las tiendas sigue en Bs).
- **Entrada de montos**: con centavos, igual que antes ("30,50" o "30.50", sin miles); sin
  centavos (CLP, PYG) "1.250" o "1,250" son mil doscientos cincuenta y "1250,5" se rechaza
  con un mensaje ("Esta moneda no usa centavos") en vez de redondear. Lo leen igual el
  formulario y la server action (precio, costo, rebaja, caja inicial, contado, movimientos,
  descuento al cobrar, límite de rebaja). El porcentaje de descuento siempre admite
  decimales. Los montos que vienen de la API ("1250.00") se escriben en el campo como en el
  país (`toMoneyInput`), así "Igual que ayer" no queda inválido en CLP.
- **Reemplazados** los "Bs" fijos de la tienda: Vender (billetes por moneda en
  `lib/format/cash.ts`), recibo ("TOTAL $"), WhatsApp, etiquetas de precio, caja,
  reportes, cierres, productos, pedidos, sucursales, Configuración (resumen y formulario de
  descuentos, vista previa del catálogo) y el catálogo público (sticker, precios, total,
  JSON-LD `priceCurrency`, descripción para buscadores).
- **Prefijo del WhatsApp** por defecto = país de la tienda (catálogo, Datos de la tienda,
  WhatsApp del catálogo). Se agregó Brasil (+55) a la lista.
- **Plantilla CSV**: el ejemplo va en enteros sin centavos. El CSV lo lee el backend
  (`Decimal` con punto), así que la validación de decimales al importar queda en I3.
- **Prueba de guardia** (`noHardcodedCurrency.test.ts`): falla con un "Bs" o "BOB" fijo, o
  con el `formatCurrency` boliviano importado, fuera de `lib/format`, Plataforma y
  marketing. Así se encontró el último que faltaba (el encabezado del cierre de caja).
- **Cambio respecto al plan: las horas**. Las horas y "hoy" se siguen calculando en La Paz
  (como antes de I2). Pasarlas a la zona del negocio toca ~20 helpers que deciden "hoy" y
  "ayer"; hacerlo a medias mostraría dos zonas en la misma pantalla. Va completo en I3
  (`storeFormat` ya trae `formatTimeShort` / `formatDateTimeShort` en la zona del negocio,
  con pruebas). Los nombres de días y meses siguen en español (D-I7).
- **Probado**: typecheck, lint (0 errores), vitest completo (pruebas nuevas de formato,
  lectura de montos por moneda, server actions en Chile, render con el proveedor, recibo,
  catálogo, "Venta registrada"). App local con una tienda en Chile: producto a `1.250`
  (guardado 1250.00), venta con billetes `2.000/5.000` y cambio `$3.750`, entrada de caja
  `2.000`, cierre contando `3.300` → "Sobra $50", límite de rebaja `1.000` (guardado
  1000.00), etiquetas `$1.250`, catálogo con `$ 1.250`, total `$1.250`, `+56 Chile` y
  JSON-LD `CLP`. En la prueba local apareció y se corrigió "Recibido $5" (lo recibido se
  leía con el formato viejo).
- Sin migración ni variables nuevas. Se despliega solo y no depende del orden con I3.

### 12.3 I3 (2026-12-25): backend, registro con país y horas del negocio

- **Montos según la moneda** (`application/use_cases/money.py`): una moneda sin centavos
  (CLP, PYG) rechaza montos con centavos con **422** (`invalid_amount`, "esta moneda no usa
  centavos"); con centavos, más de 2 decimales también es 422. Se valida en productos
  (crear y editar: precio, costo, rebaja fija), caja (inicial y contado), movimientos,
  rebaja al cobrar, límite de rebaja, **importación CSV** (error por fila) y productos que
  llegan **sin conexión** (quedan en conflicto, el resto del envío sigue). Bolivia sigue igual.
- **Descuento por porcentaje redondeado** a los decimales de la moneda (también el de
  producto): 15 % de $1.250 = $188, total $1.062 (antes habría quedado $1.062,50, que no se
  puede cobrar en pesos). En Bolivia sigue redondeando a centavos, como antes.
- **Textos con monto**: `format_money` en `countries.py` (`$ 1.000`, `S/ 14,50`,
  `Bs 1.250,00`); "La rebaja máxima permitida es …" usa la moneda del negocio. El cobro de
  la plataforma sigue en Bs (es lo que se cobra a las tiendas). `Price.currency` es `BOB`
  (código ISO) en vez de "Bs".
- **Tipo de cambio solo en BOB**: el Inicio lo muestra solo a tiendas en bolivianos (es Bs
  por dólar). La API `/exchange-rates` no cambió.
- **Registro con país**: `country` opcional en `POST /auth/register` (sin país = Bolivia,
  así las apps viejas siguen; uno desconocido = 422). Con confirmación por correo el país
  queda en los datos de la cuenta en Supabase y la tienda se crea en ese país al primer
  ingreso. La web tiene el selector "País del negocio" (sugerido por el idioma del
  navegador, dice la moneda) con su lista en `apps/web/src/lib/countries.ts`; una prueba
  del backend falla si deja de coincidir con `countries.py`. Con Google la tienda nueva
  queda en Bolivia (se cambia en Configuración antes de la primera caja).
- **Documento fiscal**: el recibo dice el del país (`RUT`, `RUC`, `NIT`…) en vez de "NIT"
  fijo. El prefijo de teléfono por país ya estaba en I2.
- **Horas y "hoy" en la zona del negocio** (lo que se movió de I2): `lib/format/datetime.ts`
  recibe la zona (sin zona = La Paz, como antes) y cada pantalla pasa la del negocio: Inicio
  (saludo, "hoy", últimas ventas), Ventas (grupos por día, "Hoy/Ayer"), recibo y WhatsApp,
  Reportes (rangos y listas), cierres, caja, Vender, pedidos, transferencias, personas, barra
  lateral y "Más". En la caja se ve la ciudad de la zona ("Lima", "Santiago").
- **Móvil**: la app de este repo todavía es un esqueleto (pantallas sin API ni sesión). Se
  cambió el "Bs 0" fijo por `lib/money.ts` (formato con la moneda de la sesión, Bolivia por
  defecto). Cuando el móvil use la sesión (que ya trae moneda y decimales desde I1), tiene
  que pasarle la moneda.
- **Probado**: SQLite 1123 y Postgres 1156 (21 pruebas nuevas de I3 más la del espejo de
  países); web: typecheck, lint y vitest 998 (horas por zona, registro con país). App local:
  registro de una bodega en Perú desde la web con confirmación por correo → la tienda se creó
  en `PE/PEN/es-PE/America/Lima` al primer ingreso; caja "Desde 10:45 · Lima" (en La Paz eran
  las 11:45), venta a las 10:45 en Ventas, Inicio y recibo; "Buen día"; sin tipo de cambio. La
  API local rechazó `990.5` en Chile y `3.505` en Perú con 422 y aceptó `990` y `3.50`.
- Sin migración ni variables nuevas.

### 12.4 Después de I3 (2026-12-25): Google y el aviso antes de la primera caja

Hueco encontrado después del deploy: una tienda creada con Google quedaba en Bolivia sin que
nadie lo eligiera, y la persona se enteraba recién al ver "Bs" en un producto (o nunca, y la
moneda se fijaba al abrir la primera caja).

- **"Crear con Google" respeta el país** elegido en Crear tienda: la web lo guarda en una
  cookie corta (`oauth_country`, httpOnly, 15 min) mientras la persona va a Google y lo manda
  en `/auth/oauth/callback`. Solo se usa si esa cuenta crea una tienda nueva; sin país o con
  uno desconocido queda Bolivia y el ingreso nunca falla. "Continuar con Google" del login no
  manda país (y borra uno viejo).
- **Aviso mientras la moneda se puede cambiar** (dueño, antes de la primera caja): en el
  Inicio "Tu negocio está en Bolivia: precios en Bs (BOB) y hora de Bolivia (La Paz)…" con
  enlace a País y moneda, y en el diálogo de la primera apertura "al abrirla, la moneda queda
  fija en …". Desaparece al abrir la primera caja. Las tiendas que ya abrieron caja (las de
  producción) no ven nada.
- **Probado**: pytest SQLite 1129 (6 nuevas de Google) y las de Google/I3 en Postgres; web
  typecheck, lint y vitest 1011 (cookie, rutas, botón, aviso). App local: tienda nueva sin
  país → aviso en Inicio y en la primera apertura; al pasar a Chile el aviso dice "$ (CLP) y
  hora de Santiago"; al abrir la caja desaparece. El paso por Google no se puede probar en
  local (el backend local no llama a Google): lo cubren las pruebas.

