# App móvil: librerías y arquitectura

Fecha: 2026-12-25. Complementa [PLAN.md](PLAN.md) §3 y §4. Como el plan, **cambia mientras
se implementa**. Las versiones se confirman al empezar M0 con `npx expo install`, que elige
la versión compatible con el SDK; los cambios se anotan en PLAN.md §12.

> **Qué cambió al implementar M0–M2 (2026-12-25).** Detalle y motivo en PLAN.md §12.
> - SDK **58** (el estable de hoy; SDK 59 sigue en beta). Se sube a 59 cuando salga estable.
> - Estilos: **`StyleSheet` + tokens del core** (opción 3 de §2.3). NativeWind v4 no está
>   confirmado para SDK 58 y v5 sigue en RC; como las pantallas solo usan `src/ui/`, se
>   puede cambiar después sin tocarlas.
> - Base local: **expo-sqlite directo** con un repositorio (`src/data/db/catalogRepository.ts`)
>   y migraciones por `PRAGMA user_version`. Drizzle queda para cuando haya más tablas
>   (ventas pendientes, M3); entra detrás del mismo repositorio.
> - El cliente HTTP está en `apps/mobile/src/data/api/` hasta C3, que lo mueve al core.
> - El cálculo de precio con descuento y la búsqueda sin tildes ya están en el core
>   (`@inventory/core/pos`, `@inventory/core/text`).

## 1. Estado del ecosistema (revisado el 2026-12-25)

- **Expo SDK 58** es la última estable (octubre de 2026): React Native 0.88 y React 19.
  **SDK 59** está en beta y sale estable a principios de enero. M0 empieza después de C0–C2
  (1 a 2 semanas), así que lo más probable es arrancar directo en **SDK 59**. Regla: el SDK
  estable más nuevo al empezar M0, nunca una beta.
- **La nueva arquitectura es obligatoria** desde SDK 55. Toda librería elegida tiene que
  soportarla (por eso no entran librerías viejas aunque sean populares).
- React 19 en el móvil y en la web: misma versión mayor de React en las dos apps.
- **NativeWind**: v4 es la estable, pero no hay confirmación de que funcione con SDK 58+;
  v5 está en RC y es la que está probada con SDK 58. Ver §3, "Estilos".

## 2. Librerías

**Criterios** para entrar: (1) soporta la nueva arquitectura; (2) la mantiene Expo, Meta,
Shopify, Software Mansion o un equipo con historial; (3) resuelve algo que no hacemos bien
con lo que ya hay; (4) se instala con `npx expo install`. Cada dependencia nativa obliga a
publicar una versión nueva en la tienda, así que **se agregan pocas y con motivo**.

### 2.1 Base

| Para qué | Librería | Por qué es la recomendable aquí |
|---|---|---|
| Plataforma | `expo` (SDK 59 o el estable al empezar), `react-native`, `react` 19 | Lo que recomienda React Native para apps nuevas; builds de Android sin Mac. |
| Motor JS | Hermes (viene con Expo) | Arranque rápido y menos memoria en Android barato. |
| Lenguaje | TypeScript en modo `strict` | Igual que la web y el core. |
| Configuración | `app.config.ts` (dinámico) | Una sola config con valores por perfil de EAS (URL de la API, nombre, ícono de prueba). |
| Builds de desarrollo | `expo-dev-client` | Permite usar librerías nativas (cámara, SQLite) en el teléfono durante el desarrollo; Expo Go no alcanza. |
| Actualizaciones | `expo-updates` + EAS Update | Arreglos de JS sin pasar por la tienda. `runtimeVersion` por versión nativa: un update nunca llega a un binario que no lo soporta. |
| Pantalla de inicio | `expo-splash-screen` | Se mantiene mientras se restaura la sesión: nunca se ve un "parpadeo" de login. |

### 2.2 Navegación y pantallas

| Para qué | Librería | Por qué |
|---|---|---|
| Rutas | `expo-router` | Rutas por archivos (como Next en la web), rutas tipadas, deep links gratis (los necesita la vuelta de Google), pestañas y hojas nativas. Incluye React Navigation por dentro: **no se instala `@react-navigation/*` aparte**. |
| Hojas (carrito, cobro, filtros) | Presentación `formSheet` de Expo Router (nativa) | Hoja nativa del sistema sin librería extra. Si hace falta más control (alturas, gestos), `@gorhom/bottom-sheet`, confirmando que soporte el SDK. |
| Bordes seguros | `react-native-safe-area-context` | Notch y barra de gestos de Android. |
| Gestos y animaciones | `react-native-gesture-handler`, `react-native-reanimated` 4 | Deslizar para anular/descartar, animaciones a 60 fps en el hilo de UI. Vienen con Expo Router. |
| Vibración | `expo-haptics` | Confirmación al escanear y al cobrar. |
| Pantalla encendida al vender | `expo-keep-awake` | Opcional, solo en Vender: el teléfono no se apaga entre clientes. Se activa desde Ajustes. |
| Teclado | `react-native-keyboard-controller` | Formularios largos (producto, cierre de caja) sin que el teclado tape el botón. Se suma en M4/M5 si `KeyboardAvoidingView` no alcanza. |

### 2.3 Diseño

| Para qué | Librería | Por qué |
|---|---|---|
| Estilos | **NativeWind** (ver decisión abajo) | Mismas clases y tokens que la web (`bg-brand-600`, `text-status-danger`): el equipo no aprende otro sistema. |
| Íconos | `lucide-react-native` + `react-native-svg` | **Los mismos íconos que la web** (`lucide-react`), con los mismos nombres. |
| Fuentes | `expo-font` con Inter, Archivo y JetBrains Mono (los `.woff2` de la web pasados a `.ttf`) | Misma identidad visual. Licencias OFL ya en `apps/web/src/fonts`. |
| Imágenes | `expo-image` | Cache en disco y memoria, placeholder, transiciones. Fotos de Cloudinary sin volver a bajarlas. |
| Avisos (toasts) | `sonner-native` | Misma API que `sonner` de la web (`toast.success("Venta registrada")`): los mensajes se escriben igual en los dos lados. Confirmar en M0 que soporte el SDK; si no, `burnt` (avisos nativos del sistema) o un `Toast` propio en `ui/`. |
| Confirmar algo peligroso | `Alert.alert` de React Native | Anular una venta, descartar una pendiente, cerrar sesión con ventas sin enviar: diálogo nativo, nunca un toast. |
| Fechas | `@react-native-community/datetimepicker` | Selector nativo para el rango de reportes y el vencimiento de lotes. |

**Decisión de estilos (se toma en M0, con una prueba de medio día):**
1. Si NativeWind v5 ya salió estable para el SDK elegido → v5 (usa Tailwind 4).
2. Si no, y v4 compila y funciona en un build de Android con ese SDK → v4.
3. Si ninguna → `StyleSheet` con los tokens de `@inventory/core/design-tokens`.

Las pantallas usan **solo componentes de `src/ui/`** (Button, Input, ListRow, …), nunca
estilos sueltos. Así, cambiar de opción afecta a `ui/` y no a 40 pantallas.

### 2.4 Datos

| Para qué | Librería | Por qué |
|---|---|---|
| Base local | `expo-sqlite` | La base oficial de Expo, soporta la nueva arquitectura, transacciones y consultas "vivas". Una base por negocio+sucursal, como Dexie en la web. |
| Acceso a la base | `drizzle-orm` + `drizzle-kit` | Tablas tipadas en TS, migraciones locales versionadas (`useMigrations`) y `useLiveQuery`: la pantalla se actualiza sola cuando el sync escribe. Es lo que Drizzle y Expo recomiendan para esta combinación. |
| Datos del servidor | `@tanstack/react-query` | Cache, reintentos, "cargando/error", paginación y pausa sin red (`onlineManager` conectado a NetInfo, `focusManager` a `AppState`). Para las pantallas que leen en línea (reportes, ventas de otros días, movimientos). |
| Estado de la app | `zustand` | Carrito y sesión. Chico, sin boilerplate. Lo demás vive en SQLite o en React Query. |
| HTTP | `fetch` + cliente del core | Sin `axios`: el mismo cliente sirve en web y móvil; el transporte se inyecta. |
| Conectividad | `@react-native-community/netinfo` | Saber cuándo vuelve la red para mandar ventas pendientes. |
| Validación | Validadores del core (`@inventory/core/products`, `pos`) | Los mismos mensajes y reglas que la web (SKU, precios con los decimales de la moneda). Sin `zod` para no tener dos fuentes de reglas. |
| Formularios | Inputs controlados; `react-hook-form` solo si el formulario de producto lo pide | Menos dependencias; se decide en M5. |

**Descartadas:** WatermelonDB (trae su propio protocolo de sync; ya tenemos el nuestro),
`axios` (redundante), MMKV para datos (SQLite ya cubre todo; MMKV no es para tokens),
Realm (deprecado por MongoDB).

### 2.5 Sesión y seguridad

| Para qué | Librería | Por qué |
|---|---|---|
| Guardar el refresh token y el `device_id` | `expo-secure-store` | Keychain en iOS, Keystore en Android: cifrado por el sistema. |
| Login con Google | `expo-web-browser` (`openAuthSessionAsync`) + `expo-linking` | Abre la página de Google en el navegador del sistema (no un WebView: Google bloquea los WebView y el usuario ve la URL real). Vuelve por deep link con `code` y `state`. **PKCE ya lo maneja el backend** (guarda el verifier por `state`), así que la app no guarda secretos del flujo. |
| UUID y aleatorios | `expo-crypto` | `randomUUID()` criptográfico para ids de ventas sin conexión. |
| Versión de la app | `expo-application` | Para la cabecera `X-Client-Version` (B1). |
| Desbloqueo con huella/PIN | `expo-local-authentication` | Opcional, M7. |

### 2.6 Cámara, archivos y compartir

| Para qué | Librería | Por qué |
|---|---|---|
| Escanear códigos | `expo-camera` (`CameraView` con `barcodeScannerSettings`) | El reemplazo oficial de `expo-barcode-scanner` (retirado). EAN-13, UPC, Code 128, QR. |
| Foto de producto | `expo-image-picker` | Cámara o galería con el permiso correcto en cada sistema. |
| Achicar la foto antes de subir | `expo-image-manipulator` | Ahorra datos móviles y respeta el límite del backend. |
| Compartir recibo | `Share` de React Native; `expo-print` + `expo-sharing` para PDF | Mandar el recibo por WhatsApp. PDF en una fase posterior. |
| Impresora térmica Bluetooth | Librería ESC/POS con config plugin de Expo (por elegir) | Común en tiendas de Bolivia. Es nativa: se elige solo si los clientes la usan (decisión pendiente en PLAN.md §12) y después de M7. |

### 2.6.1 Notificaciones push

| Para qué | Librería | Por qué |
|---|---|---|
| Recibir avisos ("llegó un pedido de la vitrina", "transferencia por recibir", "venta en conflicto") | `expo-notifications` + servicio de push de Expo | Un solo envío para Android (FCM) e iOS (APNs). El backend guarda el token de cada teléfono y manda el aviso (fase B3 de PLAN.md). |

Reglas: se pide permiso **después** de que la persona ve para qué sirve (no al abrir la app
por primera vez); el aviso no lleva montos ni datos de clientes, solo "Tienes un pedido
nuevo"; tocarlo abre la pantalla correspondiente por deep link; al cerrar sesión se borra
el token del teléfono en el backend.

### 2.7 Calidad

| Para qué | Librería | Por qué |
|---|---|---|
| Pruebas unitarias/componentes | `jest-expo` + `@testing-library/react-native` | El preset oficial de Expo. El core sigue con vitest. |
| Flujos de punta a punta | **Maestro** | Maneja la app real en el emulador o el teléfono con archivos YAML simples (entrar, vender, modo avión). Corre en CI con un emulador. |
| Lint | `eslint-config-expo` + la regla de fronteras del core | Igual criterio que la web. |
| Pantallas de error | `ErrorBoundary` de Expo Router (uno por ruta) | Si una pantalla falla se ve "Algo salió mal · Reintentar" y el resto de la app sigue andando; el error se reporta. |
| Uso de la app (qué pantallas se usan) | Por decidir (PLAN.md §12) | Útil para priorizar, pero afecta la política de privacidad y la ficha de datos de las tiendas. Sin decisión, no se mide nada. |
| Errores en producción | `@sentry/react-native` **o** lo que use la web | Decidir en M7 junto con la web; sin datos personales (correos, montos) en los eventos. |

### 2.8 Lo que se quita del `package.json` actual

`@nozbe/watermelondb`, `axios`, `@react-navigation/bottom-tabs` (lo trae Expo Router) y el
plugin `expo-barcode-scanner`. `zustand`, `nativewind` y `tailwindcss` se reinstalan con las
versiones que correspondan al SDK.

## 3. Arquitectura

### 3.1 Capas

```mermaid
flowchart TB
  subgraph mobile["apps/mobile"]
    routes["app/ (rutas de Expo Router)<br/>solo arma pantallas"]
    features["src/features/&lt;área&gt;<br/>pantallas, componentes, hooks"]
    ui["src/ui<br/>sistema de diseño"]
    data["src/data<br/>api · db · sync"]
    session["src/session<br/>tokens, tienda y sucursal"]
  end
  core["packages/core<br/>formato, permisos, productos, POS, motor del sync, tipos de la API"]
  backend["API FastAPI"]
  sqlite[("SQLite<br/>por negocio+sucursal")]
  secure[("Secure Store")]

  routes --> features
  features --> ui
  features --> data
  features --> core
  data --> core
  data --> sqlite
  data --> backend
  session --> secure
  data --> session
```

Regla de dependencias (se hace cumplir con ESLint):

- `app/` → `features/` (las rutas no tienen lógica).
- `features/` → `ui/`, `data/`, `session/`, `core`. Un área no importa de otra área; lo
  compartido sube a `ui/` o `core`.
- `data/` → `core`, SQLite, red. No importa nada de React salvo sus hooks (`useLiveQuery`,
  React Query).
- `ui/` → nada de la app (solo tokens del core). Es reemplazable.
- `core` → nada (ni React, ni React Native, ni Expo).

### 3.2 Carpetas

```
apps/mobile/
  app.config.ts
  app/
    _layout.tsx                 proveedores: sesión, React Query, tema, avisos
    (auth)/entrar.tsx, crear-tienda.tsx, recuperar.tsx, auth/callback.tsx
    (app)/_layout.tsx           exige sesión; elige negocio/sucursal si falta
    (app)/(tabs)/_layout.tsx    Inicio · Vender · Productos · Ventas · Más
    (app)/(tabs)/index.tsx, vender.tsx, productos/index.tsx, ventas/index.tsx, mas.tsx
    (app)/caja/…, productos/[id].tsx, productos/nuevo.tsx, ventas/[id].tsx,
    (app)/transferencias/…, pedidos/…, reportes.tsx, ajustes/…
  src/
    features/
      pos/        screens/, components/ (Search, Scanner, Cart, Checkout), cart.store.ts
      cash/  products/  sales/  home/  orders/  transfers/  reports/  settings/  auth/
    ui/           Button, Input, MoneyInput, ListRow, Sheet, Banner, EmptyState,
                  Skeleton, Badge, Screen (bordes seguros + tirar para actualizar)
    data/
      api/        transport.ts (Bearer + cabeceras), endpoints por área, errores
      db/         schema.ts (Drizzle), migrations/, open.ts (base por scope),
                  storage.ts (SyncStorage del core sobre SQLite)
      sync/       engine.ts (instancia del motor del core), triggers.ts (red, foco, venta)
      queries/    claves y hooks de React Query por área
    session/      store.ts (zustand), tokens.ts (secure-store), refresh.ts
    lib/          format.ts (storeFormat del core con el locale de la sesión), env.ts
  e2e/            flujos de Maestro (.yaml)
```

### 3.3 Cómo fluyen los datos

**Leer el catálogo (sin conexión primero):**
`pull` del sync → escribe en SQLite → `useLiveQuery` → la lista se actualiza.
Buscar y escanear consultan SQLite, nunca la red: es instantáneo y funciona en modo avión.

**Vender:**
carrito (reglas del core: precio con descuento vigente, totales, redondeo a los decimales
de la moneda) → `engine.queueSale()` guarda la venta en SQLite como `pending` → si hay red,
`push` inmediato → el resultado (`synced`, `conflict`, `held`, `rejected`) se guarda en la
venta y la pantalla lo muestra. Mismo protocolo y mismos estados que la web.

**Leer lo que solo está en el servidor** (reportes, ventas de otros días, movimientos de
caja): React Query → transporte → API. Sin red se muestra lo último en cache con "sin
conexión", o un estado vacío claro.

**Escribir algo que no sea una venta** (abrir/cerrar caja, editar producto, transferir):
en línea, como en la web. Sin red, el botón se desactiva con el motivo. Si más adelante
hace falta hacerlo sin conexión, se agrega al protocolo del sync (decisión registrada).

### 3.4 Sesión y llamadas a la API

- Cada llamada lleva `Authorization: Bearer`, `X-Store-Id`, `X-Branch-Id` y
  `X-Client-Version`.
- Si la API responde 401: una sola renovación a la vez (las demás llamadas esperan esa
  misma renovación) y se reintenta. Si la renovación falla: se vuelve a "Entrar" **sin
  borrar las ventas pendientes**, que se envían al volver a entrar con la misma cuenta.
- 426 (versión vieja, B1): pantalla "Actualiza la app" con enlace a la tienda.
- Modo solo lectura (plan vencido, tienda archivada): banner fijo y ventas `held`, igual
  que la web.

### 3.5 Rendimiento

- Listas: FlashList v2 (solo nueva arquitectura, que ya usamos), filas memorizadas, alto
  estimado, imágenes de tamaño fijo con `expo-image`.
- SQLite: índices en `sku`, `barcode`, `name_normalized` y `(status)` de ventas
  pendientes; escrituras del pull en una transacción por lote.
- Carrito en zustand con selectores (cambiar una cantidad no vuelve a dibujar toda la pantalla).
- Nada pesado al arrancar: se restaura la sesión, se muestra Inicio y el sync corre después.
- Metas medidas en un Android de gama baja (PLAN §7) antes de publicar.

### 3.6 Ambientes

| Perfil EAS | API | Para qué |
|---|---|---|
| `development` | Backend local (IP de tu PC en la red) | Desarrollo con `expo-dev-client`. |
| `preview` | Un entorno de prueba (por decidir) | APK interno para testers. |
| `production` | API de producción | Play Store. |

Solo `EXPO_PUBLIC_API_URL` y datos públicos en el bundle. Nada de claves.

### 3.7 Estados de carga

No hace falta una librería: se arma con React Native, Reanimated y TanStack Query.

| Caso | Qué se ve | Con qué |
|---|---|---|
| Primera carga de una pantalla en línea (ventas, reportes) | **Skeleton** con la forma de la lista | `Skeleton` de `ui/`, animado con Reanimated |
| Tirar hacia abajo para actualizar | Ruedita nativa arriba de la lista | `RefreshControl` conectado a `refetch` |
| Botón que guarda (cobrar, abrir caja) | El botón se desactiva y muestra una ruedita | `Button` de `ui/` con `loading={mutation.isPending}` |
| Siguiente página al bajar | Ruedita al final | `onEndReached` de FlashList + `useInfiniteQuery` |
| Catálogo y escáner | Nada: es instantáneo | SQLite |
| Sin red | Banner fijo "Sin conexión · las ventas se envían al volver" | NetInfo |

Regla: **skeleton solo la primera vez**; después se muestra lo que hay en cache y se
actualiza por detrás, sin parpadeos (como `PosSkeleton` en la web). Ninguna pantalla queda
en blanco: siempre carga, contenido, vacío (`EmptyState`) o error con "Reintentar".

### 3.8 Permisos

- Antes de pedir la cámara (escanear, foto) o las notificaciones, una pantalla corta que
  dice para qué es. Apple rechaza apps que piden permisos sin explicarlo.
- Si la persona lo niega: la función sigue usable por otro camino (escribir el código a
  mano) y un botón "Abrir Ajustes" (`Linking.openSettings()`).
- Los textos del permiso se configuran en `app.config.ts` (en español).

### 3.9 Decisiones de diseño iniciales

| Tema | Propuesta | Motivo |
|---|---|---|
| Modo oscuro | Solo claro al inicio (`userInterfaceStyle: "light"`) | La web es solo clara; los tokens permiten sumarlo después sin tocar pantallas. |
| Tablet | Solo celular vertical al inicio | Vender en tablet con el carrito al costado es otro diseño; se suma si los clientes lo piden. |
| Idioma | Solo español, con los textos agrupados por área | Para poder traducir después (pt-BR, plan Internacional). |
| Pantalla encendida al vender | Opcional, apagado por defecto | Ahorro de batería. |

Están en PLAN.md §12 como decisiones pendientes de confirmar.

## 4. Riesgos propios de las librerías

| Riesgo | Mitigación |
|---|---|
| NativeWind v4 no funciona con el SDK nuevo y v5 sigue en RC | Prueba de medio día en M0 con las 3 opciones de §2.3; las pantallas solo usan `ui/`. |
| `Intl` de Hermes formatea distinto que el navegador (zona horaria, `es-BO`, `formatToParts`) y el core depende de `Intl` para fechas y montos | Las pruebas de formato del core se corren también en Hermes en M0 (un build de prueba). Si algo falla, un polyfill de `@formatjs` solo para lo que falte. |
| Una librería nativa deja de mantenerse | Criterios de §2; preferir paquetes `expo-*`; revisar en cada cambio de SDK. |
| Subir de SDK cada pocos meses rompe algo | Un PR por cambio de SDK, con Maestro y el build de Android; no saltar más de un SDK a la vez. |
| `sonner-native` o `@gorhom/bottom-sheet` no soportan el SDK | Son reemplazables por componentes propios en `ui/`. |
| Push: el token del teléfono cambia o la persona desinstala la app | El backend borra los tokens que el servicio de push marca como inválidos; se vuelve a registrar el token en cada inicio de sesión. |
| La librería de impresora Bluetooth elegida no se mantiene | Elegirla solo con demanda real; aislada en `src/data/printer/` detrás de una interfaz, para cambiarla sin tocar pantallas. |

## Fuentes consultadas (2026-12-25)

- Expo: [SDK 58](https://expo.dev/changelog/sdk-58), [SDK 59 beta](https://expo.dev/changelog/sdk-59-beta.md), [lista de SDKs](https://expo.dev/sdk), [SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite), [guía local-first](https://docs.expo.dev/guides/local-first/), [FlashList](https://docs.expo.dev/versions/latest/sdk/flash-list).
- NativeWind: [plan de v5](https://github.com/nativewind/nativewind/discussions/1818), [5.0.0-rc.2](https://newreleases.io/project/npm/nativewind/release/5.0.0-rc.2), [migrar de v4](https://www.nativewind.dev/v5/guides/migrate-from-v4).
- Drizzle: [Expo SQLite](https://orm.drizzle.team/docs/connect-react-native-sqlite), [blog de Expo](https://expo.dev/blog/modern-sqlite-for-react-native-apps).
- FlashList: [v2](https://shopify.github.io/flash-list/docs/v2-migration).
- Notificaciones: [expo-notifications](https://docs.expo.dev/versions/latest/sdk/notifications/) (confirmar la configuración de FCM al empezar B3).
