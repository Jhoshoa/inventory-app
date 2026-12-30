# Plan: `packages/core` y app móvil (React Native + Expo)

Fecha: 2026-12-25. Estado: **plan, nada implementado**.

Este plan va a cambiar mientras se implementa. Cada fase empieza revisando sus supuestos
(§11) y, si aparece un riesgo, se anota en §9 con su mitigación antes de seguir. Las
decisiones que cambien se registran en §12 con fecha y motivo; no se borra lo anterior.

## 1. Qué se pidió

- Una app móvil en React Native, cuidada en todas sus pantallas: buen diseño, rápida,
  que escale, segura.
- Compartir con la web la lógica que no dibuja pantallas (`packages/core`), para que un
  arreglo de lógica quede hecho en los dos lados.
- Planear todas las fases, sabiendo que en el camino van a aparecer riesgos nuevos.

## 2. Revisión del análisis previo (contra el código, en `main` 187802c)

**Lo que está bien y se mantiene:**

- La idea: `apps/web` y `apps/mobile` importan reglas de negocio de `packages/core` (TS
  puro), enlazado con pnpm, sin publicar nada.
- El sync se separa en reglas (core) + almacenamiento + transporte (cada app):
  `createSyncEngine({ storage, transport })`.
- El core no puede usar `window`, `document`, `next/*`, Dexie ni React; se hace cumplir
  con ESLint.
- El backend sigue siendo la autoridad (stock, permisos, precios, montos por moneda).
- Se hace por partes y cada paso deja la web funcionando.

**Lo que hay que corregir o agregar:**

| # | Qué decía o faltaba | Qué hay en realidad | Consecuencia |
|---|---|---|---|
| 1 | "Configurar Metro" para que el móvil use el core | `apps/mobile` es un esqueleto de **141 líneas** (7 pantallas vacías y `lib/money.ts`). Expo 52, sin lockfile, sin `node_modules`. `@nozbe/watermelondb`, `axios`, `zustand` y `@react-navigation/bottom-tabs` están en `package.json` pero **nadie los usa**. Usa el plugin `expo-barcode-scanner`, que Expo ya retiró. | La app se rehace sobre el Expo actual; no se "configura" la que hay. |
| 2 | `pos/order.ts` "solo importa un tipo de Dexie" | Importa `openOfflineDb` (código de Dexie), hace `fetch("/api/products/…")` y usa `sessionStorage`. `pos/catalog.ts` también abre Dexie. | Se parte: lo puro (`resolveOrderItems`, armado del carrito) al core; los "cargadores" quedan en cada app. |
| 3 | No nombraba los formateadores de I2 | Lo más valioso para compartir es `lib/format/storeFormat.ts`, `storeLocale.ts`, `cash.ts`, `lib/countries.ts` y `lib/auth/permissions.ts` (montos por moneda, decimales, zona horaria, permisos). Son puros. | Van en la **primera** fase del core. |
| 4 | "Tipos generados desde openapi.json" | Existe el script `openapi:types`, pero **no hay tipos generados** en el repo: los tipos de la API están escritos a mano en cada `features/*/types.ts`. | Generarlos es un paso aparte (C4), no bloquea. Mientras, los tipos a mano se mueven al core. |
| 5 | El riesgo principal era "cuidar el core" | El riesgo mayor es el **deploy de la web**: `docker-compose.yml` construye la web con `context: apps/web` y su propio `pnpm-lock.yaml`. Con un workspace, `packages/core` queda **fuera del contexto** y el build de Dokploy se rompe. | Fase C0 solo para esto, ensayada con el build de Docker en local antes de mergear. |
| 6 | El precio con descuento vivía "en el sync" | `computeEffectivePrice` e `isDiscountExpired` están dentro de `syncEngine.ts`, y `pos/catalog.ts` los importa de ahí. | Se mueven a `core/pos/pricing.ts` antes de partir el sync. |
| 7 | No mencionaba al backend | El móvil necesita cambios del backend: Google OAuth vuelve siempre a `FRONTEND_URL/auth/callback` (no a la app); no hay forma de exigir una versión mínima de la app; no hay forma de pedir que se borre la cuenta (lo exigen las tiendas de apps). | Fase B1 (y B2 para borrar la cuenta). |
| 8 | No mencionaba las tiendas de apps | Apple y Google tienen reglas propias: cobro de suscripciones dentro de la app, borrar la cuenta desde la app, política de privacidad, revisión de cada versión. | §8 y fase M7. |
| 9 | ~2.000–3.000 líneas | Contado: ~2.500 líneas sin tests en los candidatos, más ~1.500 de tests que se mueven con ellos. | La estimación es correcta. |

Otras diferencias a tener en cuenta: la web usa React 19 y el móvil usa la versión de React
que trae su SDK de Expo. Por eso el core no puede tener hooks ni componentes; solo
funciones y tipos.

## 3. Decisiones de tecnología

Cada una se revisa al empezar su fase (las versiones cambian rápido). El detalle de cada librería, por qué se eligió, las descartadas y la arquitectura de la app están en [ARQUITECTURA.md](ARQUITECTURA.md).

| Tema | Decisión | Por qué / alternativa descartada |
|---|---|---|
| Base | **Expo** (SDK estable más nuevo al empezar M0), Expo Router, nueva arquitectura, Hermes | Lo recomendado por React Native hoy; builds en la nube sin Mac propia para Android. |
| Builds y actualizaciones | **EAS Build** (perfiles `development`, `preview`, `production`) y **EAS Update** para arreglos de JS | Un arreglo de JS llega sin pasar por la tienda; lo nativo sí pasa por la tienda. Canal de update atado a la versión nativa (`runtimeVersion`) para no mandar JS a una app que no lo soporta. |
| Base local | **expo-sqlite**, una base por negocio+sucursal (igual que Dexie en la web) | WatermelonDB trae su propio protocolo de sync y nosotros ya tenemos el nuestro (`/sync/push`, `/sync/pull`). Se quita la dependencia. |
| Tokens | Refresh token en **expo-secure-store** (Keychain/Keystore); access token solo en memoria | Nunca en AsyncStorage (no está cifrado). |
| HTTP | `fetch` con un cliente chico en el core (transporte inyectable) | Sin `axios`: una dependencia menos y el mismo código en web y móvil. |
| Datos del servidor | **TanStack Query** para las pantallas que leen en línea (cache, reintentos, pausa sin red) | Evita reinventar cache y estados de carga. |
| Estado de la interfaz | **Zustand** solo para carrito y sesión | Lo demás vive en SQLite o en TanStack Query. |
| Estilos | **NativeWind** con los mismos tokens de color que la web (`brand-*`, `status-*`) | El equipo ya piensa en Tailwind. Si NativeWind no soporta bien el SDK elegido, plan B: `StyleSheet` con los tokens del core. |
| Tokens de diseño | `packages/core/design-tokens` (colores, radios, espacios) → la web los vuelca a sus variables CSS, el móvil a su tema | Un solo lugar para la marca. |
| Listas | **FlashList** | Listas de cientos de productos fluidas en Android de gama baja. |
| Escáner | **expo-camera** (lector de códigos incluido) | `expo-barcode-scanner` fue retirado. |
| Imágenes | **expo-image** (cache en disco) | Fotos de productos de Cloudinary sin volver a bajarlas. |
| Conectividad | **@react-native-community/netinfo** | Para disparar el sync al volver la red. |
| Errores | Lo que use la web en producción (hoy `lib/observability/client.ts`); si se agrega Sentry, en ambos | Sin datos personales en los reportes. |
| Pruebas | Core: **vitest**. Móvil: **jest-expo** + Testing Library. Flujos: **Maestro** en emulador | Maestro maneja la app real (tocar, escribir, escanear con imagen de prueba). |
| Monorepo | **pnpm workspaces** solamente | Turborepo se suma solo si los tiempos de CI lo piden. |

El core se consume **como código TS sin compilar** (`exports` con subrutas en su
`package.json`): Next lo transpila con `transpilePackages`, Metro lo entiende directo.
Sin paso de build, sin versiones del core que se desincronicen.

## 4. Arquitectura

### 4.1 Repo

```
pnpm-workspace.yaml        packages: ["apps/web", "apps/mobile", "packages/*"]
package.json               solo scripts de conveniencia y "packageManager"
pnpm-lock.yaml             uno solo, en la raíz
packages/core/
  src/format/              storeFormat, storeLocale, datetime, phone, cash, currency
  src/countries/           países del registro (espejo del backend, test ya existente)
  src/auth/                permissions, roles
  src/products/            tipos, schemas (validación), list (filtros/orden), form
  src/pos/                 tipos, carrito, pricing (descuentos), order (resolver pedido)
  src/sync/                createSyncEngine + puertos SyncStorage y SyncTransport
  src/api/                 tipos de la API (a mano; luego generados), errores, cliente fetch
  src/design-tokens/
apps/web/                  pantallas, server actions, proxy, cookies, Dexie, PWA
apps/mobile/               pantallas RN, SQLite, secure-store, cámara
apps/backend/              sin cambios de estructura
```

Reglas del core (ESLint `no-restricted-imports` y `no-restricted-globals`): nada de
`window`, `document`, `localStorage`, `sessionStorage`, `next/*`, `react`, `react-native`,
`dexie`, `expo-*`. La hora "ahora" y los UUID entran por parámetro o puerto, para que las
pruebas sean deterministas.

### 4.2 El sync, partido

```ts
interface SyncStorage {          // Dexie en la web, SQLite en el móvil
  getProducts / putProducts / getMeta / setMeta
  queueSale / listPending / markSyncing / markResult / resetStuckSyncing
}
interface SyncTransport {        // proxy de Next en la web, Bearer en el móvil
  push(body): Promise<SyncPushResponse>
  pull(body): Promise<SyncPullResponse>
}
createSyncEngine({ storage, transport, scope, deviceId, now, uuid })
```

Lo que **no cambia**: el protocolo con el backend (mismo `device_id`, `X-Store-Id`,
`X-Branch-Id`, venta con `user_id` del autor, estados `pending/syncing/synced/conflict/
rejected/held`). El móvil es "otro equipo" para el backend, como un segundo navegador.

### 4.3 App móvil

```
apps/mobile/
  app/                       rutas de Expo Router
    (auth)/                  entrar, crear tienda, recuperar clave, vuelta de Google
    (app)/(tabs)/            Inicio · Vender · Productos · Ventas · Más
    (app)/caja, productos/[id], ventas/[id], transferencias, pedidos, reportes, ajustes
  src/
    features/<área>/         pantallas y componentes por área (como la web)
    ui/                      sistema de diseño: Button, Input, MoneyInput, Sheet, Toast,
                             ListRow, EmptyState, Skeleton, Badge, Banner
    db/                      SQLite: esquema, migraciones locales, SyncStorage
    api/                     transporte Bearer, renovación de token, cabeceras
    session/                 secure-store, tienda/sucursal elegida, bloqueo
```

Sesión: al abrir, se lee el refresh token del secure-store, se renueva con `X-Store-Id` y
`X-Branch-Id` guardados, y recién entonces se muestran las pantallas (splash mientras
tanto). Sin red, se entra con la última sesión válida guardada y se trabaja sin conexión,
como en la web.

## 5. Pantallas (todas las vistas)

Criterio: el celular es para **operar** la tienda (vender, caja, stock, ventas). Lo
administrativo pesado (planes, catálogo masivo, importar CSV, plataforma) se abre en la
web con un enlace. Cada pantalla respeta el rol (`permissions` del core) igual que la web.

| Área | Pantallas | Rol | Notas de diseño |
|---|---|---|---|
| Acceso | Entrar (correo o Google), Crear tienda (con país, como #69), Recuperar clave, Elegir negocio y sucursal | Todos | Teclado correcto por campo, "mostrar clave", errores en el campo. |
| Inicio | Saludo, estado de caja, ventas del periodo, pedidos pendientes, transferencias por recibir, aviso "Tu negocio está en …" (#69) | Todos (montos solo dueño) | Tarjetas grandes, tirar para actualizar. |
| Vender | Buscar, escanear, carrito, cobrar (efectivo con cambio, QR, transferencia, tarjeta), venta hecha, compartir recibo | Todos | Una mano, botones abajo, vibración al escanear, funciona sin red. Venta sin red marcada "pendiente". |
| Caja | Abrir (con aviso de primera caja), movimientos, cerrar con conteo, historial | Dueño (cajero ve estado) | Teclado numérico, montos según la moneda del negocio. |
| Productos | Lista con filtros, detalle, crear/editar, foto con cámara, ajustar stock, lotes y vencimientos, stock por sucursal | Según permiso | FlashList, búsqueda local en SQLite (instantánea). |
| Transferencias | Lista, enviar, recibir | Según permiso | |
| Ventas | Lista por día, detalle, anular (con motivo) | Según permiso | Ventas pendientes/en conflicto arriba, con reintentar/descartar. |
| Pedidos | Pedidos de la vitrina, atender | Según permiso | Aviso push de pedido nuevo (B3 y M6b, §10). |
| Reportes | Resumen del periodo (Hoy / 7 días / Mes), comparación, cómo te pagaron, más vendidos, todas las sucursales | Todos (como la API y la web); "Todas las sucursales" solo dueño con el plan | Cierres, movimientos y descargas, en la web. |
| Más / Ajustes | Perfil, cambiar negocio/sucursal, datos del equipo (envíos pendientes), cerrar sesión, "Abrir en la web" para el resto | Todos | Cerrar sesión avisa si quedan ventas sin enviar. |
| Estados globales | Sin conexión, modo solo lectura (plan vencido/archivado), sesión vencida, actualización obligatoria | Todos | Banner fijo, nunca una pantalla rota. |

Accesibilidad: tamaño de letra del sistema respetado, áreas táctiles de 44 px o más,
etiquetas para lector de pantalla, contraste AA (mismos tokens que la web).

## 6. Seguridad

- Refresh token solo en secure-store; access token en memoria; renovación con la misma
  tienda y sucursal del equipo (ya lo hace el backend con `X-Store-Id`/`X-Branch-Id`).
- Google con **PKCE y `state`** por deep link (`tutiendamiga://auth/callback` o App Link
  verificado). El backend acepta solo URIs de retorno de una lista permitida (B1).
- El bundle no lleva secretos: solo variables `EXPO_PUBLIC_*` públicas (URL de la API).
- Al cerrar sesión o cambiar de cuenta se borra la base local de ese negocio (antes se
  intenta enviar lo pendiente y se avisa si queda algo), igual que la web.
- Bloqueo opcional con biometría/PIN del teléfono al volver a la app (fase M7).
- `device_id` generado una vez y guardado en secure-store.
- Sin logs con tokens, correos o montos en producción.
- Firma de la app con credenciales de EAS; la llave de subida de Play se guarda fuera del repo.
- No se usa "certificate pinning" al inicio: un certificado renovado dejaría la app sin
  conexión hasta publicar una versión nueva. Se revisa si el negocio lo pide.

## 7. Rendimiento y escala

- Catálogo y búsqueda desde SQLite con índices en `sku`, `barcode` y nombre normalizado;
  FTS si la búsqueda con `LIKE` no alcanza en catálogos grandes (medir con 5.000 productos).
- FlashList en toda lista larga; filas memorizadas; imágenes con tamaño fijo y cache.
- Pull incremental (`last_pulled_at`) como la web; push en lotes.
- Sync al abrir, al volver la red, al vender y cada N minutos con la app abierta; sin
  tareas en segundo plano al inicio (las restricciones de Android/iOS lo hacen poco
  confiable). Se revisa en M7.
- Medir en un Android de gama baja real: arranque en frío < 3 s, escaneo→carrito < 300 ms,
  lista de productos a 60 fps. Si no se cumple, no se sale a la tienda.
- Paginación en todo lo que viene del servidor (ventas, movimientos).

## 8. Tiendas de apps (reglas que afectan el diseño)

- **Cobro de la suscripción:** Apple y Google exigen su propio sistema de pago para vender
  servicios digitales dentro de la app. Decisión inicial: la app **no vende planes**; muestra
  el estado del plan y el modo solo lectura. Revisar las reglas vigentes de ambas tiendas
  antes de M7 (cambian con frecuencia y por país).
- **Borrar la cuenta:** si la app permite crear cuentas, Apple exige poder pedir el borrado
  desde la app, y Google Play exige un enlace para pedirlo. Hecho en **B2**: en la app (Más →
  Borrar mi cuenta), en la web (Mi perfil) y la página pública `/legal/borrar-cuenta` (el enlace
  para la ficha de Play). El admin de plataforma lo procesa en Plataforma → Borrados, con
  exportación previa.
- Política de privacidad y la sección de datos de Play/App Store, coherentes con lo que la
  app guarda (catálogo y ventas sin conexión en el equipo).
- **Android primero** (es lo que más se usa en Bolivia y es más barato de publicar); iOS
  después, con el mismo código.

## 9. Riesgos y mitigaciones

Se agregan filas a medida que aparezcan.

| Riesgo | Mitigación |
|---|---|
| El workspace rompe el build de la web en Dokploy (contexto `apps/web`) | C0 aislado: el compose pasa a contexto raíz con un Dockerfile que copia solo `apps/web` + `packages/core` y usa el lockfile de la raíz. Ensayo local con `docker compose build web` y la app levantada antes de mergear. Vuelta atrás: revertir el merge. |
| Mover archivos rompe imports o tests de la web | Una carpeta por PR, typecheck + lint + vitest + build. Al principio se dejan reexportaciones en las rutas viejas (`@/lib/format/currency` → core) y se quitan después. |
| Partir el sync pierde una venta sin conexión | Los 670 líneas de pruebas del sync pasan al core sin cambiar sus casos; se suma una prueba de contrato que corre la misma batería con el storage de Dexie (fake-indexeddb) y con el de SQLite. Prueba manual: vender sin red en la web antes/después del cambio. |
| Las ventas pendientes de la web cambian de formato | El esquema de Dexie no se toca en C3; solo se envuelve. Si hiciera falta, migración local versionada como la de Fase 0. |
| Un cambio en el core rompe la otra app | CI corre los tests de core, web y móvil en todo PR que toque `packages/core`. |
| App vieja en un celular que nunca se actualiza manda datos que el backend ya no entiende | B1: cabecera `X-Client-Version` en todas las llamadas + versión mínima en el backend (respuesta 426 con mensaje "Actualiza la app"). EAS Update para arreglos de JS. |
| Reloj del teléfono mal puesto (ventas con fecha rara) | El backend ya decide el día de negocio con la zona del negocio; la venta sin red guarda la hora del equipo y el servidor la registra con su hora de recepción también (revisar en M2). |
| Dos equipos del mismo cajero venden el último producto sin red | Igual que hoy en la web: el servidor decide (conflicto) y la venta queda para reintentar o descartar. Se muestra claro en Ventas. |
| Cambio de dependencias nativas obliga a pasar por la tienda | `runtimeVersion` por versión nativa; las dependencias nativas se agrupan en releases planificados. |
| NativeWind incompatible con el SDK elegido | Probarlo en M0 antes de construir pantallas; plan B `StyleSheet` + tokens. |
| El ID de la app (`com.inventory.app`) es genérico y **no se puede cambiar** después de publicar | Decidido el 2026-12-28: `digital.tutiendamiga.app` (Android e iOS). No depende del dominio: cambiar de dominio después no lo toca (§12). |
| Tu checkout principal tiene ~200 archivos modificados (fin de línea) | Mover archivos en un worktree limpio; avisarte antes de cada merge que mueva archivos para que no choque con tus cambios locales. |
| `Intl` de Hermes formatea fechas o montos distinto que el navegador | Correr las pruebas de formato del core en Hermes en M0; polyfill de `@formatjs` solo si falta algo |
| Una pantalla falla y cierra la app | `ErrorBoundary` por ruta (ARQUITECTURA.md §2.7): la pantalla muestra "Reintentar" y el resto sigue |
| Permisos pedidos sin explicar (motivo de rechazo de Apple) o negados | Pantalla previa que explica y camino alternativo si se niega (ARQUITECTURA.md §3.8) |
| Un teléfono con un bug satura la API (reintentos sin fin) | Límite de requests por equipo en el backend (M7) y reintentos con espera creciente en el cliente |
| Notificaciones con datos sensibles en la pantalla bloqueada | Los avisos no llevan montos ni datos de clientes |
| Expo Go de la Play Store pasa a SDK 59 y deja de abrir la app (SDK 58) | Subir a SDK 59 cuando salga estable; mientras, en el emulador y el teléfono de prueba se instala el Expo Go 58 (docs/mobile/LOCAL.md) |
| El backend cuenta "poco stock" incluyendo los agotados | La app los muestra por separado (como su filtro); visto al probar en el emulador |
| Las versiones de Expo se cuelan en la web por el workspace de pnpm | La web declara las suyas (`eslint-plugin-react-hooks`, tipos de React para `next`); el CI de la web corre lint y typecheck |
| Una regla movida al core cae en "Bs" en una tienda de otro país (el móvil no pasa la moneda) | C2: en el core la moneda del negocio es **obligatoria** (recibo, billetes rápidos, descuentos, validar producto, ganancia); una prueba del core falla si aparece "Bs"/"BOB" fuera de `format/` |
| Mover el carrito y los productos rompe la venta de la web | C2 con re-exportaciones en las rutas viejas (ningún import de la web cambia), las mismas pruebas movidas con su código, e2e de Vender y sin conexión en el CI y venta real en la web local, con y sin red |
| Al partir el sync, una operación escribe en la base de otro negocio si la sesión cambia a mitad de un envío | C3: `storage.open()` devuelve la base del negocio al empezar y la operación entera usa esa (igual que antes con `openOfflineDb()`) |
| Un adaptador de base (Dexie, SQLite) que no deshace la transacción deja ventas a medias | La batería de contrato (`@inventory/core/sync/testing`) incluye "una transacción que falla no deja ningún cambio"; se comprobó que falla si se quita la transacción de Dexie |
| Los tipos escritos a mano dejan de coincidir con la API sin que nadie se entere | C4: `openapi.json` y `src/api/schema.ts` se comparan en el CI, y `drift.ts` (core y móvil) hace fallar el typecheck si un tipo a mano ya no coincide |
| La API responde `discount_type` como `str` libre (sin restricción en la base) | Excepción anotada en `packages/core/src/api/drift.ts`. Antes de tiparla en el backend, revisar en producción que solo haya "percentage"/"fixed" (si no, la respuesta fallaría) |
| El `user` de login/refresh está declarado como `dict` libre en la API | El móvil revisa el resto de la respuesta; tiparlo en el backend es una mejora aparte |
| Una venta enviada con POST /sales que se corta por tiempo se registra dos veces al reintentar | M3: toda venta del móvil va por la cola del sync (guardar → enviar → leer el estado), con o sin red. El servidor la reconoce por su id ("duplicate") |
| expo-sqlite no encola las escrituras: una escritura que llega durante una transacción entra en ella y se pierde si se deshace | M3: el adaptador SQLite tiene una cola propia (una escritura a la vez). Prueba que intercala una escritura con una transacción que falla; falla si se quita la cola |
| La app se cierra con ventas "enviando" y quedan trabadas | Al abrir la base pasan a "por enviar" (el servidor las reconoce si ya llegaron) |
| Cerrar sesión o cambiar de tienda con ventas sin enviar | Cerrar sesión avisa que se borran y NO se registran (botón "Cerrar y borrarlas"); cambiar de tienda primero intenta enviarlas y avisa que quedan guardadas para cuando vuelvas |
| Una descarga del catálogo pisa el stock con el del servidor y "devuelve" lo de las ventas sin registrar; al descartar una venta rechazada el stock se sumaba dos veces (también en la web) | M3, en el core: la descarga sigue descontando las ventas por enviar, por revisar y en espera, y cada producto guarda el stock del servidor (`server_stock`) para no devolver de más al descartar. Probado en el emulador: venta sin red, el servidor queda en 0, se rechaza, se descarta → "Agotado" (antes mostraba 2) |
| Sin conexión no se sabe si la caja está abierta | Se deja vender (el servidor decide); si estaba cerrada la venta queda por revisar con el motivo |
| La cámara del emulador no tiene imagen | El escáner se probó hasta abrir la cámara; leer un código real queda para el teléfono (pendiente) |
| Las reglas de la caja (diferencia al contar, validar montos) se escriben dos veces y se separan | M4: pasan a `@inventory/core/cash`; la web las re-exporta sin cambiar sus pruebas y el móvil usa las mismas |
| Abrir o cerrar la caja sin red dejaría la caja del teléfono distinta de la del servidor | M4: la caja no funciona sin red (aviso y botones apagados); Vender sí. Cada acción vuelve a leer la caja, así Vender se bloquea o se desbloquea solo |
| La fecha de la jornada ("2026-12-25") leída como medianoche UTC cae el día anterior en La Paz | Se muestra tomándola a mediodía UTC (`businessDateText`, con prueba) |
| Cerrar la caja por error | Confirmación con lo contado y la diferencia; la jornada de hoy se puede reabrir (queda en el historial) |
| Crear o editar un producto sin red dejaría el catálogo del teléfono distinto del servidor | M5: crear, editar, foto y stock necesitan red (aviso y botón apagado). Al guardar se baja el catálogo, así Vender lo ve enseguida |
| El formulario ofrece un descuento que la tienda no permite y la API lo rechaza recién al guardar | M5: lee `GET /store` y muestra solo los tipos permitidos, o una nota de que se activan en la web; valida con los mismos topes que la web. Visto en el emulador (antes salía el 403 al guardar) |
| La foto del celular (varios MB) tarda o falla por datos móviles | M5: se achica a 1200 px en JPEG antes de subirla (unos cientos de KB) y la subida tiene 60 s de espera |
| El `fetch` de Expo (el global en SDK 58) no acepta el archivo `{ uri, type, name }` de React Native ("Unsupported FormDataPart implementation") | M5: la foto va como `File` de `expo-file-system`. Visto en el emulador; la prueba de jest comprueba que se usa `File` |
| En Android, sacar la foto con la cámara y recortarla en el selector dejaba la promesa sin volver | M5: sin el recorte del selector; la foto se sube como se sacó, achicada. Visto en el emulador con Expo Go |
| Cambiar el stock desde Editar se saltaría el historial | Editar no tiene stock (la API tampoco lo acepta en PATCH); solo Agregar/Descontar, que dejan movimiento y lote |
| La subida de la foto a Cloudinary no se puede probar en local (la API local tiene la clave `local-not-configured`) | En el emulador la foto llega a la API y pasa sus chequeos (tamaño, tipo); falta verla subida contra un Cloudinary de prueba o en staging |
| Enviar o recibir una transferencia sin red dejaría el stock del teléfono distinto del de las sucursales | M5b: las transferencias necesitan red (la lista dice "Sin conexión", los botones se apagan). Después de enviar, recibir o cancelar se baja el catálogo, así Vender ve el stock nuevo |
| El stock del catálogo del teléfono puede estar viejo y dejar pedir más de lo que hay | M5b: el formulario avisa con el stock del catálogo ("Hay 15 en Principal: pides 20") y la API vuelve a validar al enviar; su mensaje se muestra tal cual |
| Tocar "Enviar" dos veces o reintentar tras un corte crea dos transferencias | M5b: cada formulario lleva su `client_key` (la API devuelve la misma); si ya se guardó, el reintento edita ese borrador (PUT) en vez de crear otro. Con prueba de jest |
| Se guarda el borrador pero el envío falla (no alcanza el stock) | M5b: se avisa "El borrador T-000N quedó guardado" y el formulario sigue abierto para corregir y reenviar el mismo |
| Al cambiar de sucursal en Más, Inicio se quedaba cargando hasta tirar hacia abajo (también antes de M5b) | M5b: el cambio borra solo las consultas que no están en pantalla y las de pantalla se vuelven a pedir con la sucursal nueva. Visto en el emulador antes y después |
| Recibir de menos sin decir por qué | M5b: si llegó menos, el botón pide elegir una razón (faltó, llegó dañado, otro); la diferencia queda en la transferencia y en el historial |
| El detalle de un pedido no tiene GET por id en la API | M6.1: se toma de la lista ya cargada; si se abre directo, se buscan los últimos 100 y, si no está, se dice "No se encontró el pedido" (no se inventa) |
| El carrito o el pedido en cobro quedaban al cambiar de tienda o sucursal (riesgo de cobrar en la sucursal equivocada) | M6.1: al cambiar de tienda o sucursal se vacían el carrito y el pedido en cobro. Con prueba de jest |
| "Cobrar en Vender" usa el stock del catálogo del teléfono, que puede estar viejo | M6.1: el carrito toma lo que el catálogo dice (avisa "pidieron 20, solo hay 11") y al cobrar la API vuelve a validar; si no alcanza, la venta queda por revisar como cualquier otra |
| Anular sin red dejaría el stock del teléfono distinto | M6.1: anular necesita red (el botón se apaga sin conexión); al anular se pide el catálogo de nuevo y se actualizan Inicio y las listas. Si otro equipo ya la anuló (409) o ya no se puede (403), se avisa y se vuelve a leer |
| La web dice "sin conexión" a toda venta que no sea de la web; en el celular todas pasan por la cola | M6.1: el celular dice desde dónde se hizo ("En este celular", "En otro equipo", "En línea"), no si fue sin red |
| Compartir el recibo de una venta anulada (el texto no dice que se anuló) | M6.1: en el celular una venta anulada no ofrece "Compartir recibo". En la web sigue igual (se puede revisar aparte) |
| Los reportes los calcula la API: sin red no hay | M6.2: sin conexión la pantalla lo dice y no pide nada (no se calcula con el catálogo del teléfono, que no tiene todas las ventas) |
| Comparar con un período en que la tienda no existía da "+100%" falso | M6.2: solo se compara si la tienda ya estaba abierta al empezar el período anterior (misma regla que la web, ahora en el core); antes de abrir, la API da 400 y la pantalla dice "Tu tienda aún no estaba abierta" |
| La API cuenta "artículos" como líneas por venta, no unidades (11 aguas y 2 arroces = "2") | M6.2: el celular no muestra ese número; las unidades van en Más vendidos. Visto en el emulador. La web lo sigue mostrando (se puede revisar aparte) |
| Con todas las sucursales, las anuladas no se pueden contar por sucursal | M6.2: con "Todas las sucursales" Anuladas muestra "—" (la web tampoco las cuenta) |
| B2: borrar una tienda con datos por error | Tres frenos: 30 días para cancelar, exportación obligatoria (la API no deja borrar sin ella) y escribir el correo de la cuenta. Solo el rol admin de plataforma (`platform.accounts.delete`); todo queda en el Registro |
| B2: una tabla nueva con `store_id` quedaría sin borrar | Una prueba recorre todas las tablas con `store_id` y falla si alguna no está en la lista de lo que se borra o de lo que se guarda (`account_purge.py`) |
| B2: el correo de la persona quedaría en lo que se guarda (pagos, solicitudes, invitaciones de otras tiendas) | Se enmascara (`a***@dominio`) en toda columna de correo de la base, así una tabla nueva queda cubierta sola. Con prueba. El Registro interno de la plataforma puede tener el correo dentro de sus datos: no se toca |
| B2: otra dueña entra a la tienda durante los 30 días | Al borrar se vuelve a calcular: si ya no es la única dueña, esa tienda no se borra (se le quita la marca de solo lectura). Con prueba |
| B2: con el modo consulta apagado (`READ_ONLY_MODE_ENABLED=false`), una tienda en solo lectura no deja entrar, y quien pidió el borrado no podría cancelarlo | El pedido de borrado entra igual en solo lectura (`enters_read_only`). Con prueba |
| B2: el borrado de la base sale bien pero falla el de Supabase (acceso) | Los datos quedan borrados y el pedido completado con "falta borrar el acceso"; botón "Reintentar borrar el acceso". Mientras tanto la cuenta local queda inactiva y sin tiendas; no se probó qué pasa si en ese rato entra con Google, por eso hay que reintentar enseguida |
| B2: el celular leía el solo lectura de `access_status` (la columna), que un pedido de borrado no cambia | La app usa primero `access_level` (el nivel que calcula la API, el que hace cumplir con 402); las sesiones guardadas de antes siguen con `access_status` |
| M1b: Google vuelve a la web en vez de a la app | gotrue no avisa si `redirect_to` no está en `GOTRUE_URI_ALLOW_LIST`: manda a `SITE_URL`. Se agregó `tutiendamiga://auth/callback` en docker-compose.yml y se comprobó en el gotrue local (con esa dirección el enlace la conserva; con otra, vuelve a la web) |
| M1b: alguien pide que el código de Google llegue a otra dirección | El backend acepta solo `tutiendamiga://auth/callback` (y Expo Go `exp://…/--/auth/callback` fuera de producción); cualquier otra da 400. El código además sirve solo con el verificador PKCE que guarda el backend |
| M1b: en Android la sesión de Google "se cierra" antes de que llegue el enlace | expo-web-browser da por cerrada la sesión cuando la app vuelve al frente; se vio en el emulador que eso puede ganarle al enlace. La app escucha el enlace aparte y lo espera 2 segundos más |
| M1b: una cuenta de Google sin tienda entra desde la app | En v1 la app no crea tiendas: el backend responde 403 `no_store` (sin crear nada) y la app explica que la tienda se crea en la web |
| Rechazo en la revisión de Apple/Google | Revisar §8 antes de enviar; primero pista interna de Play y TestFlight. |

## 10. Fases (un PR cada una)

Las fases C* (core) no cambian lo que ve nadie: son refactor con las mismas pruebas.

| Fase | Qué | Depende de | Cómo se prueba | Tamaño |
|---|---|---|---|---|
| **C0** | Workspace pnpm en la raíz, lockfile único, Dockerfile y compose de la web con contexto raíz, CI ajustado. **Sin mover código.** | — | Build de Docker local + app local + CI | 1 día |
| **C1** | `packages/core` con format, countries, permissions, design-tokens y sus tests; la web los importa del core (reexportaciones temporales) | C0 | vitest core y web, typecheck, lint, build, app local (montos BO/CL/PE) | 1–2 días |
| **C2** | Core de productos y POS: tipos, schemas, list, form, pricing, carrito, `resolveOrderItems`; cargadores quedan en la web | C1 | Igual + flujo de venta en la app local | 2 días |
| **C3** | Sync partido: `createSyncEngine` + puertos; adaptadores Dexie y proxy en la web | C2 | Batería del sync en el core + contrato con Dexie + venta sin red en la web local | 3 días |
| **B1** | Backend para el móvil: retorno de Google a la app (lista permitida), `X-Client-Version` y versión mínima, revisión de CORS/rate limit para clientes nativos | — (en paralelo a C*) | pytest SQLite y Postgres | 1–2 días |
| **M0** | Base de la app: Expo actual, quitar dependencias sin uso, Expo Router, sistema de diseño (`ui/`), tokens, perfiles EAS, ID definitivo, CI (typecheck, lint, jest) | C1 | Dev build en Android real; pantallas de muestra | 3 días |
| **M1** | Sesión: entrar, crear tienda con país, Google, renovar, elegir negocio/sucursal, cerrar sesión, solo lectura | M0, B1 | jest + Maestro contra backend local | 3 días |
| **M2** | Datos sin conexión: SQLite, adaptadores del sync, pull/push, pendientes y conflictos | M1, C3 | Contrato del sync con SQLite + modo avión en el teléfono | 3–4 días |
| **M3** | Vender: buscar, escanear, carrito, cobrar, recibo, venta sin red | M2, C2 | Maestro + teléfono real con códigos impresos | 4 días |
| **M4** | Caja e Inicio | M3 | Maestro + app local | 3 días |
| **M5** | Productos (lista, detalle, crear/editar, foto, stock, lotes) y transferencias | M2 | Maestro + Cloudinary de prueba | 4–5 días |
| **M6** | Ventas, pedidos, reportes, ajustes y "abrir en la web" | M4 | Maestro | 3–4 días |
| **B2** | Pedir el borrado de la cuenta (app y web) + proceso del admin con exportación | — | pytest + prueba manual en local | 2–3 días |
| **B3** | Notificaciones push: tabla de tokens por teléfono y persona, registrar/borrar token, envío con el servicio de push de Expo para pedidos de la vitrina, transferencias por recibir y ventas en conflicto; limpieza de tokens inválidos | M1 | pytest + teléfono real | 2–3 días |
| **M6b** | Push en la app: permiso explicado, registro del token, abrir la pantalla al tocar el aviso | B3, M6 | Teléfono real | 1–2 días |
| **M7** | Salida: errores en producción, accesibilidad, rendimiento en gama baja, biometría, ficha de la tienda, privacidad, pista interna de Play, luego producción | M6, B2 | Checklist de §7 y §8, testers reales. Incluye ícono, splash, capturas para la ficha, textos de permisos, límite de requests por equipo en el backend | 1 semana + revisión de la tienda |
| **C4** (opcional) | Tipos de la API generados desde `openapi.json` dentro del core, con chequeo en CI de que no quedaron viejos | C2 | typecheck en las dos apps | 1–2 días |
| **Después** | iOS (TestFlight), impresora Bluetooth de recibos (si los clientes la usan), tablet, modo oscuro, sync en segundo plano | M7 | — | — |

Orden sugerido: C0 → C1 → (C2 y B1 en paralelo) → M0 → C3 → M1 → M2 → M3 → M4 → M5 → M6
→ B2 → B3 → M6b → M7. B3 puede hacerse en paralelo desde M1. Las fases del core se pueden mergear y desplegar solas: no cambian nada visible.

## 11. Al empezar cada fase

1. Releer esta sección del plan y §9.
2. Verificar en el código que los supuestos siguen ciertos (archivos, endpoints, versiones).
3. Revisar versiones actuales (Expo SDK, NativeWind, expo-sqlite) y sus notas de cambios.
4. Si algo cambió o apareció un riesgo: anotarlo en §9 con su mitigación y, si cambia una
   decisión, en §12. Recién entonces programar.
5. Al terminar: §13 con lo hecho, lo probado y lo que **no** se pudo probar.

## 12. Registro de decisiones

| Fecha | Decisión | Motivo |
|---|---|---|
| 2026-12-25 | Expo + Expo Router; expo-sqlite en vez de WatermelonDB; sin axios | §3 |
| 2026-12-25 | La app no vende planes; Android primero | §8 |
| 2026-12-25 | Core como TS sin compilar, consumido por Next (`transpilePackages`) y Metro | §3 |
| 2026-12-25 | SDK de Expo: el estable más nuevo al empezar M0 (hoy SDK 58; SDK 59 sale en enero). Drizzle sobre expo-sqlite. Estilos: NativeWind v5, v4 o StyleSheet según la prueba de M0 | [ARQUITECTURA.md](ARQUITECTURA.md) §1–§2 |
| 2026-12-25 | M0 arranca en **SDK 58** (59 sigue en beta). Subir a 59 apenas salga estable: Expo Go de la Play Store solo abrirá SDK 59 | Regla de §1 de ARQUITECTURA.md |
| 2026-12-25 | Estilos con **`StyleSheet` + tokens del core**, no NativeWind | v4 sin confirmar para SDK 58 y v5 en RC. Las pantallas solo usan `src/ui/`: cambiarlo después no las toca |
| 2026-12-25 | **expo-sqlite directo** con repositorio y migraciones por `user_version`; Drizzle después | Solo 2 tablas por ahora; evita configurar Babel/Metro para importar SQL. Drizzle entra en M3 detrás del repositorio si suma |
| 2026-12-25 | Cliente HTTP en `apps/mobile/src/data/api` hasta C3 | Se probó primero en el teléfono; C3 lo mueve al core con el motor de sync |
| 2026-12-25 | Precio con descuento y búsqueda sin tildes movidos al core antes de C2 | Los necesitaba el catálogo móvil; la web los re-exporta sin cambios |
| 2026-12-25 | Fuentes con `@expo-google-fonts` (Inter, Archivo Black) | Las `woff2` de la web no sirven en Android/iOS |
| 2026-12-25 | C2: al core van tipos, reglas y textos de Productos y Vender (`@inventory/core/products`, `@inventory/core/pos`); quedan en la web lo que lee `FormData`, Dexie, `fetch`, `sessionStorage` y las rutas de la web | El core no puede tocar el navegador (regla de ESLint); el móvil usa las mismas reglas con SQLite |
| 2026-12-25 | La búsqueda de Vender sin conexión no distingue tildes (`matchesPosQuery`, también para el móvil) | Al probar C2, "cafe" no encontraba "Café" sin red. Con red busca el backend (`ilike`), que todavía sí las distingue: queda como mejora aparte |
| 2026-12-25 | C3: el motor de sync es `createSyncEngine({ storage, transport, getScope, getDeviceId, newId })` en `@inventory/core/sync`. La base es un puerto de operaciones simples con `transaction`; la lógica (descuento de stock, grupos por sucursal, estados) queda en el core | El móvil solo escribe el adaptador SQLite y el transporte; la misma batería de contrato lo prueba |
| 2026-12-25 | El esquema de Dexie y la prueba del sync de la web no cambian | La prueba vieja (fetch + Dexie) queda como guardia de que la web se comporta igual |
| 2026-12-25 | C4: los tipos generados viven en `@inventory/core/api` (`ApiSchema<"…">`); los tipos a mano se quedan, pero se comprueban contra los generados (`drift.ts`) | Cambiar todos los imports a los generados era mucho movimiento sin beneficio; así cualquier diferencia rompe el typecheck |
| 2026-12-25 | `openapi.json` vuelve a estar al día y el CI del backend lo exige | Estaba desde noviembre sin regenerar |
| 2026-12-25 | La web fija `eslint-plugin-react-hooks` 5 y los tipos de React que usa Next | Con la app en el workspace, pnpm resolvía las versiones de Expo para la web (lint y typecheck rotos) |
| 2026-12-25 | M3: el móvil usa el motor de sync del core con un adaptador SQLite (misma batería de contrato que memoria y Dexie, en jest con sql.js); `catalogSync.ts` se borró | Una sola lógica de ventas sin red para las dos apps |
| 2026-12-25 | M3: todas las ventas pasan por la cola, aunque haya red | Evita ventas dobles si un envío se corta; el resultado se muestra como "registrada", "guardada en el teléfono", "guardada" (tienda en consulta) o el motivo del rechazo |
| 2026-12-25 | M3: el escáner usa `expo-camera` (viene en Expo Go 58; sin micrófono) | Lee EAN, UPC, Code 128/39 y QR sin otra dependencia nativa |
| 2026-12-25 | M3: el descuento manual de la venta todavía no está en el móvil | La web lo tiene; se suma cuando se pida (el core ya lo soporta) |
| 2026-12-25 | M4: Caja en el móvil igual que la web (abrir con montos rápidos de la moneda y "igual que la última", aviso de la primera caja, entradas/salidas, anular con razón, cerrar contando o sin contar, reabrir, últimos cierres). El cajero solo ve el estado | Dueño y encargado manejan la caja desde el teléfono; el botón de Vender ya no manda a la web |
| 2026-12-25 | M4: los pedidos de la vitrina y las transferencias en Inicio quedan para M6 (con su pantalla) | Mostrarlos sin poder abrirlos confunde; M4 se limita a la caja |
| 2026-12-25 | M5: los pedidos de crear, editar y ajustar stock se arman en el core (`@inventory/core/products/payload`); la web los usa desde ahí | Las dos apps mandan exactamente lo mismo a la API |
| 2026-12-25 | M5: crear y editar productos solo el dueño (como la web); Agregar/Descontar stock dueño y encargado; el cajero solo ve | Mismos permisos que la web (`canManageProducts`, `canAdjustStock`) |
| 2026-12-25 | M5: las transferencias entre sucursales van en un PR aparte (M5b) | M5 ya es grande; las transferencias tienen su propio flujo (enviar, recibir) y conviene revisarlas solas |
| 2026-12-25 | M5: borrar productos y crear categorías siguen solo en la web | Son poco frecuentes y borrar es delicado; en el teléfono se elige una categoría existente |
| 2026-12-25 | M5: dependencias nuevas `expo-image-picker`, `expo-image-manipulator`, `expo-file-system` y `@react-native-community/datetimepicker` (todas vienen en Expo Go 58) | Foto (cámara/galería, achicar, subir) y elegir fechas de vencimiento con el selector del sistema |
| 2026-12-27 | M5b: los tipos, textos, visibilidad y pedidos de transferencias pasan a `@inventory/core/transfers`; la web los re-exporta | Las dos apps muestran y mandan lo mismo |
| 2026-12-27 | M5b: cancelar una transferencia solo dueño y encargado (`canCancelTransfer`), igual en la web | Es lo que pide la API (permiso de enviar); la web lo tenía escrito en la página y ahora usan la misma regla |
| 2026-12-27 | M5b: cargar stock desde una planilla sigue solo en la web | Es trabajo de escritorio (archivo CSV) |
| 2026-12-27 | M5b: Inicio muestra "N transferencias por recibir" y lleva a la lista (lo que M4 dejó para M6) | Ya existe la pantalla para abrirlas |
| 2026-12-27 | M5b: al guardar un borrador editado se vuelve al detalle; una nueva reemplaza el formulario por su detalle | "Atrás" no vuelve a un formulario ya guardado. Visto en el emulador |
| 2026-12-27 | M6 se parte en dos PRs: **M6.1** Ventas y Pedidos de la vitrina; **M6.2** Reportes y Ajustes | En la web son ~2.600 líneas (ventas y pedidos) y ~5.500 (reportes y ajustes); revisarlas juntas es difícil |
| 2026-12-27 | M6.1: las reglas de ventas (rangos, grupos por día, textos, recibo, anular) y de pedidos (pestañas, conteos, mensaje de WhatsApp, pasar a Vender) pasan a `@inventory/core/sales` y `@inventory/core/orders`; la web las re-exporta | Las dos apps muestran lo mismo; en el core el mensaje de WhatsApp recibe la moneda (no cae en "Bs") |
| 2026-12-27 | M6.1: en el celular Ventas tiene Hoy / Ayer / 7 días y el filtro por estado; elegir fechas a mano, exportar e imprimir quedan en la web | Lo frecuente en el teléfono es ver hoy; exportar e imprimir son de escritorio |
| 2026-12-27 | M6.1: "Cobrar en Vender" desde un pedido llena el carrito con el catálogo del teléfono (las mismas reglas del core: sin stock o borrado no entra) y al terminar ofrece cerrar el pedido | Igual que la web; el pedido se atiende sin pasar a la computadora |
| 2026-12-27 | M6.1: Ventas es una pestaña (entre Productos y Más); Pedidos va en Más y en Inicio cuando hay pendientes | Ventas se mira todos los días; los pedidos solo cuando llegan |
| 2026-12-27 | M6.1: los pedidos son de la sucursal elegida (como en la API); el número de pendientes cambia al cambiar de sucursal | Es lo que devuelve la API con la sucursal del encabezado. Visto en el emulador (Centro 0, Principal 2) |
| 2026-12-27 | M6.2: Reportes en el celular para todos los roles (el plan decía Dueño) | La API y la web ya lo dan a cualquier usuario activo; esconderlo solo en el celular no protege nada |
| 2026-12-27 | M6.2: en el celular solo el reporte de ventas; cierres, movimientos de caja, descargas y el stock quedan en la web, con un botón que abre el mismo rango | Son tablas y archivos de escritorio |
| 2026-12-27 | M6.2: "Ajustes de la tienda" (datos, vitrina, equipo, plan) se abren en la web, solo para el dueño (como la web) | Son formularios largos que se usan poco; Más ya tenía perfil, cambiar tienda o sucursal, envíos pendientes y cerrar sesión |
| 2026-12-27 | M6.2: las reglas de reportes (rangos, comparación, ticket, reparto por pago y sucursal, quién ve todas las sucursales) pasan a `@inventory/core/reports`; la web las re-exporta | Los dos muestran los mismos números con las mismas reglas |
| 2026-12-28 | ID de la app: `digital.tutiendamiga.app` (Android e iOS). Nombre visible: "Tu Tiendamiga" (se puede cambiar después) | El ID es único en Play Store y no se cambia nunca; no depende del dominio. Revisado: no hay otra app publicada con ese ID |
| 2026-12-28 | La primera versión solo deja **entrar** (con correo o Google, y recuperar clave); la tienda se crea en la web | Revisión más simple en las tiendas y sale antes; crear tienda (país, plan, prueba) ya funciona en la web |
| 2026-12-28 | B2 (borrado de cuenta): la persona lo pide en la app o la web; hay 30 días para cancelar y mientras tanto las tiendas donde es la única dueña quedan en solo lectura; el admin de plataforma exporta y recién entonces ejecuta. Se borran las tiendas donde era la única dueña; de las demás solo sale. Quedan los cobros (contabilidad) y las ventas que hizo, sin su nombre ni correo | Lo que se habló el 2026-12-25 (borrado completo, solo el admin, con descarga previa) más el plazo para arrepentirse. Apple y Google lo piden para publicar |
| 2026-12-28 | Versión 1: Android mínimo el que trae Expo por defecto; solo claro, solo celular, solo español; sin impresora Bluetooth (el recibo se comparte); solo registro de errores (sin estadísticas de uso); push en la 1.1 | Menos para probar y sale antes; cada cosa se puede sumar después sin rehacer |
| 2026-12-28 | Recuperar la clave: se pide desde la app y se cambia en la web (el enlace del correo abre la web en el teléfono) | La página de la web ya existe y está probada; un enlace que abra la app necesita App Links (dominio verificado), que se puede sumar después |
| 2026-12-28 | Probar con APK instalado (EAS, gratis) antes de pagar Google Play. Apple, después; en iPhone se usa la web instalada | Los 25 USD de Play son únicos por cuenta (todas las apps); Apple cobra 99 USD al año |
| 2026-12-28 | La API queda en un dominio fijo (`api.tutiendamiga.digital`): si la web cambia de dominio, el viejo de la API se mantiene funcionando al menos un año | La dirección de la API va grabada en cada versión instalada |

### Decisiones pendientes (tuyas)

- Cuenta de Google Play: personal (con tu carnet, pide una prueba cerrada de 12 testers por 14 días) o de organización (necesita empresa con D-U-N-S). Se paga recién al publicar.
- Apple Developer (99 USD al año): para más adelante.
- ¿Tus clientes usan impresora térmica Bluetooth? (para después de la versión 1).

## 13. Hecho

| Fase | PR | Qué quedó | Probado |
|---|---|---|---|
| C0 | #72 | Workspace pnpm en la raíz, un lockfile, Dockerfile de la web desde la raíz | Build Docker de la web, tests de la web |
| C1 | #73 | `packages/core`: formatos, países, permisos, colores (la web los re-exporta) | 69 tests del core, 945 de la web, espejo de países del backend |
| B1 | #74 | Versión mínima de la app (`MOBILE_MIN_VERSION`, 426) | pytest (SQLite y Postgres) |
| M0 | este | App Expo (SDK 58), expo-router, kit de UI con los colores y fuentes de la web, cliente HTTP, pantalla de error | Jest (30), typecheck, lint, expo-doctor 20/20 |
| M1 | este | Entrar con correo, sesión guardada (abre sin red con la última), renovar token, cerrar sesión borrando el catálogo de esa tienda, cambiar de tienda/sucursal en Más | Emulador Android con la API local |
| M2 (parte) | este | Catálogo en SQLite por tienda+sucursal, búsqueda instantánea sin tildes, filtros de stock, detalle, actualizar al entrar, al volver a la app, al volver la red y tirando hacia abajo | Emulador: sin red, búsqueda, producto creado en la API aparece al actualizar |
| Inicio | este | Caja, ventas de hoy, alertas de stock, últimas ventas | Emulador |

| C2 | este | `packages/core/src/products` (tipos, validar formulario y stock, lista, detalle, lotes) y `src/pos` (tipos, carrito, cobro, recibo, armar el pedido, producto del catálogo guardado, búsqueda sin tildes). La web re-exporta | 138 tests del core, 891 de la web (los demás se movieron), typecheck y lint de las tres, imagen Docker de la web; en la web local: venta con red, venta sin red (API apagada) que se envía al volver, detalle del producto y recibo de WhatsApp |
| C3 | este | `packages/core/src/sync`: tipos, puertos, motor, base en memoria, API de mentira y batería de contrato. La web: `dexieSyncStorage.ts`, `syncTransport.ts` y `syncEngine.ts` con los mismos exports | 171 tests del core (33 del contrato en memoria), 924 de la web (la prueba vieja del sync sin cambios + el contrato con Dexie), móvil 30. En la web local: descarga con el motor nuevo; venta sin red; "en línea" con el servidor caído (queda pendiente); "Enviar ahora" al volver (llega al servidor, stock 1 → 0) |
| C4 | este | `packages/core/src/api/schema.ts` generado (openapi-typescript, ahora solo en el core), `api:types`/`api:check`, `drift.ts` en el core y en el móvil, chequeos en el CI del backend y de la web, LF fijo para los dos archivos | typecheck de core, web y móvil; se rompió un tipo a propósito y `tsc` lo marcó; `api:check` pasa; mismas versiones de FastAPI/Pydantic que el CI |

| M3 | este | Vender (buscar, escanear, carrito con deshacer, cobrar con cambio y billetes rápidos, cliente, recibo para compartir), ventas sin red con el motor del core sobre SQLite, Ventas por revisar (reintentar/descartar), "Ventas en este teléfono" en Más, aviso al cerrar sesión o cambiar de tienda. Core: campos del catálogo para buscar (código, categoría, mínimo, foto) y stock reservado por las ventas sin registrar | Core 175, web 928, móvil 88 (contrato SQLite 37); typecheck y lint de las tres. Emulador con la API local: venta con red (llega a la base), venta sin red que se envía sola al volver la red, rechazo por stock con red (motivo y el carrito se queda), rechazo de una venta sin red → por revisar → descartar, escáner hasta abrir la cámara |

Pendiente: ~~entrar con Google en la app (M1)~~ (hecho en M1b), cambio de tienda/sucursal con una cuenta que tenga varias, y leer un código de barras real con el teléfono (M3).
| M4 | este | Caja (`/caja`, desde Inicio, Más y el bloqueo de Vender): estado, abrir, reabrir, resumen con lo que debería haber, entradas y salidas, anular, cerrar contando o sin contar, últimos cierres; el cajero solo ve el estado. Core: `@inventory/core/cash` (la web re-exporta) | Core 183, web 928, móvil 100; typecheck y lint. Emulador con la API local: gasto registrado y anulado, cierre contando (en la base: debería 403,50, contado 400, −3,50), Vender bloqueado → "Abrir caja" lleva a la Caja → reabrir → Vender se desbloquea. **No probado en el emulador**: abrir una jornada nueva (hoy ya estaba abierta; cubierto en jest), el aviso de la primera caja y la vista del cajero (jest) |

| M5 | este | Productos en el celular: crear (precio, costo con ganancia en vivo, stock inicial con vencimiento, unidad, código con escáner, SKU, categoría, descuento según la tienda), editar, detalle con foto (sacar, elegir, quitar), lotes y últimos movimientos, Agregar stock (con vencimiento = lote nuevo) y Descontar (razón y lote). Core: `products/payload` (la web lo usa). Catálogo de funcionalidades actualizado | Core 189, web 928, móvil 114; typecheck y lint de las tres; pytest de capabilities. Emulador con la API local: crear "Empanada de pollo" (en la base: precio, costo, SKU, código generado, lote 30/12 ×20), aparece en Productos, descontar 2 "Roto o dañado" del lote, agregar 12 con vencimiento 15/01/2027 (lote nuevo), editar el precio a 8,50, la foto sale de la cámara y llega a la API, el escáner abre, la tienda sin descuentos muestra la nota. **No probado**: la foto subida de verdad a Cloudinary (falta la clave local), elegir de la galería, leer un código real, el selector de fecha de iOS |

| M5b | #83 | Transferencias en el celular (Más e Inicio): lista Por recibir / Enviadas / Todas, nueva (destino, buscar o escanear, cantidad con aviso de stock, nota), guardar borrador, editar, enviar, recibir (cantidad por producto y razón si llegó menos), cancelar con confirmación, historial. Core: `@inventory/core/transfers` y `canCancelTransfer` (la web los usa). Arreglo: Inicio ya no se queda cargando al cambiar de sucursal | Core 202, web 923, móvil 129; typecheck y lint de las tres; pytest de capabilities. Emulador con la API local (dueño con 2 sucursales): enviar 6 Arroz de Principal a Centro (en la base 15 → 9), cambiar a Centro, Inicio muestra "1 transferencia por recibir", recibir 5 de 6 "Llegó dañado" (Centro 4 → 9, en la base `received`, 5, `damaged`), borrador de 2 → editar a 3 → enviar (Principal 9 → 6) → cancelar (vuelve a 9), aviso de "pides más de lo que hay". **No probado**: escanear un código real, un encargado o cajero de verdad (cubierto en jest), muchas transferencias (páginas de 20), iOS |
| M6.1 | #84 | Ventas en el celular (pestaña): Hoy / Ayer / 7 días, filtro por estado, resumen del rango con anuladas aparte, lista por día, detalle (productos, descuento, pago, cliente, desde dónde), compartir recibo, anular con razón (solo si la API lo permite). Pedidos de la vitrina (Más e Inicio): Pendientes / Contactados / Cerrados / Todos con conteos, detalle, WhatsApp con el pedido escrito, estado, pago recibido, "Cobrar en Vender" con cliente puesto y "Cerrar pedido" al terminar. Inicio: últimas ventas abren el detalle, "Ver todas las ventas", tarjeta de pedidos pendientes. Core: `@inventory/core/sales` y `@inventory/core/orders` (la web los usa). Arreglo: el carrito se vacía al cambiar de tienda o sucursal | Core 220, web 906 (las pruebas de ventas y pedidos pasaron al core), móvil 150; typecheck y lint de las tres; pytest de capabilities. Emulador con la API local: vender 2 Arroz en Centro (base 9 → 7), verla en Ventas e Inicio, anular "Error al cobrar" (base 7 → 9, resumen Bs 0 y "1 anulada"), compartir recibo (hoja de Android con el texto). Pedido creado en la vitrina local (Arroz 2, Agua 2 L 20): en Centro 0 pendientes, en Principal 2; WhatsApp abre wa.me, marcar contactado y pago (base `contacted`, `t`), Cobrar en Vender (aviso "pidieron 20, solo hay 11", Bs 107, cliente puesto), Cerrar pedido (base `closed`, venta 107 con cliente, Agua Principal 0), Inicio "1 pedido pendiente". **No probado**: WhatsApp instalado (el emulador abre Chrome; el texto está en jest), un cajero o encargado de verdad (jest), anular sin red y el 409 real (jest), más de 50 ventas o 30 pedidos (páginas), iOS |
| M6.2 | este | Reportes en el celular (Más e Inicio "Ver reporte"): Hoy / 7 días / Mes, total con comparación contra el período anterior, ticket promedio, anuladas, cómo te pagaron (con %), más vendidos (10), "Todas las sucursales" con reparto por sucursal (dueño con el plan), aviso del día de apertura, "aún no estaba abierta", sin ventas → Ir a Vender, botón a la web con el mismo rango. Más: "Ajustes de la tienda" (dueño, en la web). Core: `@inventory/core/reports` (la web lo usa) | Core 231 (+11 de reportes; las de la web pasaron al core), web 900, móvil 166; typecheck y lint de las tres; pytest de capabilities y ruff. Emulador con la API local, números comparados con la base: Principal 7 días Bs 193 / 15 ventas / 7 anuladas / ticket 12,87; Todas Bs 209 / 16 (Principal 193, Centro 16), anuladas "—"; Hoy Bs 107 igual que Inicio; aviso "abrió el 23/12"; top 10; Más con Reportes y Ajustes. **No probado**: la comparación en pantalla (la tienda QA abrió hace 4 días, no hay período anterior; en jest), la URL exacta del botón web (el emulador abre el navegador; en jest), un cajero de verdad (jest), iOS |

| B2 | este | Pedir el borrado de la cuenta: app (Más → Borrar mi cuenta), web (Mi perfil) y página pública `/legal/borrar-cuenta` (para la ficha de Play). 30 días para cancelar; mientras tanto las tiendas donde es la única dueña quedan en solo lectura (avisos, Vender y el 402 hablan del borrado, no del pago). Plataforma → Borrados: lista, exportar (ZIP con productos, ventas, caja y stock por tienda), rechazar con motivo, borrar escribiendo el correo, reintentar el acceso. Al borrar: los datos de esas tiendas se borran, la persona sale de las demás y queda anónima (también su correo en lo que se guarda), los cobros y el Registro se quedan, la tienda queda "Tienda eliminada" sin cobro, y se borra el usuario de Supabase. Correos a la persona y al equipo. Migración 072. Core: `@inventory/core/account`. El móvil lee `access_level` (antes `access_status`). App ID fijado: `digital.tutiendamiga.app` | pytest 1198 (SQLite; 1231 en Postgres antes de los últimos cambios de texto y de enmascarar correos), ruff; migración 072 en un Postgres vacío (sube, baja, se puede correr dos veces, RLS) y en la base local. Core 236, web 914, móvil 170; typecheck y lint de las tres. En local con cuentas de prueba nuevas: pedir en la web → franja, Vender bloqueado, cancelar → vuelve; pedir desde el emulador → la app pasa a solo lectura sin volver a entrar; correos en Mailpit; exportar (ZIP revisado), borrar antes de tiempo → 409, correo equivocado → botón apagado, borrar → en la base 0 productos, ventas, sucursales y membresías, tienda "Tienda eliminada", usuario anónimo y fuera de Supabase, la cajera sigue en su otra tienda; la app vuelve a Entrar y el login da 401; rechazar → la tienda vuelve a escribir y le llega el motivo. **No probado**: el botón "Exportar datos" de la web (la descarga del navegador; sí por la API y en vitest), el fallo de Supabase y "Reintentar" en local (pytest), borrar fotos de Cloudinary (falta la clave local), cancelar desde el emulador (jest), iOS |

| M1b | este | Entrar con Google en la app: el backend arma la dirección de Google con vuelta a `tutiendamiga://auth/callback` (lista cerrada; Expo Go fuera de producción), la app la abre en el navegador del teléfono y cambia el código por la sesión con el mismo PKCE de la web. Una cuenta sin tienda recibe 403 `no_store` y no se crea nada. `+native-intent` lleva el enlace de vuelta a Entrar. Recuperar la clave dentro de la app (`/recuperar`, trae el correo de Entrar). El 401 de Google llega en español. `GOTRUE_URI_ALLOW_LIST` suma la vuelta de la app | pytest 1214, ruff; core 236, móvil 187; typecheck y lint. Emulador con la API y el gotrue locales: Google apagado → mensaje claro; con Google encendido solo en la API: se abre Chrome, el enlace de vuelta (enviado con adb, como lo haría Supabase) llega a la app, la app llama al backend y el gotrue real rechaza el código falso → mensaje en español; volver atrás sin entrar no muestra error. Recuperar: pedir desde la app → correo en Mailpit → cambiar la clave en la web → entrar en la app con la clave nueva. gotrue local: la vuelta de la app se conserva y una desconocida va a la web. **No probado**: entrar con una cuenta de Google real (no hay cliente de Google en local; hay que probarlo con el APK contra producción después del deploy), el aviso "sin tienda" en el emulador (pytest y jest), iOS |

| APK | este | `eas.json`: `preview` arma un APK y `production` un AAB, los dos contra `https://api.tutiendamiga.digital` (la URL va en el perfil; `app.config.ts` corta el build si falta o no es https). `versionCode` lo lleva EAS y sube solo. Ícono, ícono adaptable (con monocromo) y splash con la boleta sonriente de la web; también en la pantalla de entrar. Sin permiso de "mostrar sobre otras apps". Flujos de Maestro en `apps/mobile/maestro/` (entrar, caja, vender, pedir y cancelar el borrado), solo para desarrollo | jest (config, eas.json, logo), `expo prebuild` revisando el manifiesto, Maestro 4/4 en el emulador con la API local. **Sin probar:** el build en la nube de EAS y el APK en un teléfono |

Para armar el APK (una vez, con tu cuenta gratis de expo.dev): `cd apps/mobile`, `pnpm dlx eas-cli login`, `pnpm dlx eas-cli init` (escribe el `projectId` en `app.json`; súbelo al repo) y `pnpm dlx eas-cli build -p android --profile preview`. EAS da un enlace para bajar e instalar el APK. `assets/store-icon-512.png` es el ícono para la ficha de Play (M7).

| F1 | este | EAS Update (`expo-updates`, canal por perfil, `runtimeVersion` por huella de lo nativo), APK de prueba solo arm64 (AAB con armeabi-v7a + arm64), librerías nativas para las fases que siguen (`expo-document-picker`, `expo-sharing`, `expo-print`) y buscar por código de barras en Productos (abre el producto o, si no está, ofrece crearlo con ese código) | jest (config, eas.json, scripts, escaneo), emulador (botón y pantalla de cámara), `expo prebuild` con `expo.modules.updates` en el manifiesto. **Sin probar:** recibir un update en el APK |
| F2 | #92 | Ajustes de la tienda en el celular (Más › Ajustes, solo el dueño): datos de la tienda, vitrina (link, horario, destacados), país y moneda, precios y descuentos. Core: `@inventory/core/settings` (la web lo usa) | jest, typecheck y lint; emulador: guardar vitrina, descuentos y teléfono, ver país |
| F3 | #94 | Equipo (invitar por correo, roles, permisos, sucursales de cada uno, revocar) y Sucursales (agregar, editar, activar, cómo va cada una). Core: `@inventory/core/team` | jest, core, web; emulador: la invitación llega a Mailpit, revocar, ver sucursales |
| F4 | #95 | Categorías, Lugares y Etiquetas con QR (imprimir o PDF para compartir; "Imprimir etiqueta" en el detalle del producto). Core: `@inventory/core/catalog` | jest, core, web; emulador: crear categoría y lugar, vista previa de impresión con QR real, compartir `etiquetas.pdf` |
| F5a | #96 | Reportes sin web: Cierres de caja (si cuadró y el detalle), Movimientos de caja, Movimientos de stock (también el cajero; el día en la zona de la tienda) y Descargas (los 4 CSV con nombre y Compartir). Caja → País y Borrar cuenta → Descargas, dentro de la app. Core: `reports/closings` y `reports/movements` | jest 255, core 267, web; emulador: secciones por rol, stock de hoy, `ventas-…csv` en Compartir (y 200 `text/csv` en la API). **Sin probar:** un cierre real en pantalla (jest) |
| F5b | #97 | Cargar stock por planilla CSV en Transferencias (dueño o encargado con Multi-sucursal): revisa el servidor, suma con la clave de la revisión (Reintentar no suma dos veces), aviso si el archivo se repite. Core: `transfers/stockLoad` | jest 256, core 271, web; emulador con 2 sucursales: `llegada.csv` con `;` y CRLF → revisar → sumar 5 u. → el mismo archivo avisa. En Expo Go se lee con `fetch` (la copia del selector queda fuera de la carpeta de la app). **Sin probar:** Drive en un teléfono real |
| F6 | este | Plan solo para ver (Ajustes › Plan): estado con textos neutrales, lo que se paga al mes, saldo, fechas e historial; **sin botón de pago ni de cambiar de plan** (regla de Google Play, ver §8). Los textos que mandaban a la web para categorías, descuentos, sucursales y plan ahora nombran la pantalla de Ajustes. Core: `settings/billing` (la web lo usa) | jest 258, core 275 (una prueba revisa que los textos del celular no inviten a pagar), web; emulador: Plan de la tienda QA (prueba, Bs 50, historial) |

### Publicar cambios en el APK instalado

Paso a paso, con los errores típicos: [ACTUALIZAR-APP.md](ACTUALIZAR-APP.md).

- **Cambios de JS** (pantallas, textos, arreglos): `cd apps/mobile` y `pnpm run update:preview --message "qué cambió"`. Sube en 1–2 minutos; el APK lo baja al abrirse y se ve **la próxima vez** que se abre.
- **Cambios nativos** (librería nueva con código nativo, permisos, ícono, nombre): `pnpm dlx eas-cli build -p android --profile preview` e instalar el APK nuevo. Si `update` dice que no hay builds compatibles, es esto.
- Los scripts ponen la API de producción (como `eas.json`); `eas update` a mano sin ellos armaría la app contra el backend local.
- Para Play: `pnpm run update:production` (canal `production`).

Siguiente: F2 a F6 (Tienda, Equipo y sucursales, Categorías/lugares/etiquetas, stock por CSV y reportes, Plan en solo lectura), luego M7. Push (B3 y M6b) en v1.1.
