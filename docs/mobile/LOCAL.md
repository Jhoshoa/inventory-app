# App móvil en local

Cómo correr la app contra el backend local, en el emulador de Android o en tu teléfono.

## Lo que necesitas

- El stack local corriendo (API en `:8001`, web en `:3010`). Ver `apps/backend/README.md`.
- Node 22 y pnpm 9 (`corepack enable`), o Docker (abajo).
- **Expo Go para SDK 58.** La app usa SDK 58. La Play Store pronto solo tendrá Expo Go para
  SDK 59: si la versión de tu teléfono no abre la app, instala la 58 desde
  [expo-go-releases](https://github.com/expo/expo-go-releases/releases) (archivo
  `Expo-Go-58.x.apk`) o espera a que la app suba a SDK 59.

## 1. Instalar

```bash
pnpm install
```

Desde la raíz del repo (es un workspace: instala web, core y móvil).

## 2. A qué API se conecta

`apps/mobile/.env` (copia de `.env.example`):

| Dónde corre la app | `EXPO_PUBLIC_API_URL` | `EXPO_PUBLIC_WEB_URL` |
|---|---|---|
| Emulador de Android | `http://10.0.2.2:8001` (el emulador ve tu PC en `10.0.2.2`) | `http://10.0.2.2:3010` |
| Teléfono en tu Wi-Fi | `http://<IP de tu PC en la red>:8001` | `http://<IP>:3010` |

Para el teléfono, la API tiene que escuchar en la red (no solo en `127.0.0.1`) y el
firewall tiene que dejar pasar el puerto. Nunca apuntes la app de desarrollo a producción.

## 3. Arrancar Metro

```bash
cd apps/mobile && pnpm start
```

- **Emulador:** con el emulador abierto, tecla `a`; o en Expo Go → "Enter URL" →
  `exp://10.0.2.2:8081`.
- **Teléfono:** escanea el QR con Expo Go (mismo Wi-Fi que la PC).

### Con Docker (sin Node en la PC)

Desde la raíz del repo. Si Docker corre en una VM (Docker Desktop), `--network host` no expone el puerto: publícalo.

```bash
docker run -d --name inv-metro -p 127.0.0.1:8081:8081 -v "$PWD":/app -w /app/apps/mobile \
  -e REACT_NATIVE_PACKAGER_HOSTNAME=10.0.2.2 -e EXPO_PUBLIC_API_URL=http://10.0.2.2:8001 \
  -e EXPO_PUBLIC_WEB_URL=http://10.0.2.2:3010 node:22-alpine sh -c "corepack enable && pnpm install && npx expo start"
```

El primer bundle tarda ~1 minuto. Si un cambio no aparece, cierra y vuelve a abrir la app en
Expo Go.

## 4. Emulador de Android (Linux)

```bash
export JAVA_HOME=~/Android/jdk ANDROID_HOME=~/Android/Sdk
~/Android/Sdk/emulator/emulator -avd inv_phone
```

`inv_phone` es un Pixel 6 con Android 15 (API 35) y 2 GB de RAM. Para crear otro:
`avdmanager create avd -n inv_phone -k "system-images;android-35;google_apis_playstore;x86_64" -d pixel_6`.

## 5. Qué probar

| Prueba | Cómo |
|---|---|
| Entrar | Cuenta de prueba local (nunca una real). Clave mala → "Correo o contraseña incorrectos." |
| Sesión guardada | Cierra Expo Go y ábrela: entra sola. |
| Sin conexión | Con la app abierta, modo avión: aparece el aviso, Productos y la búsqueda siguen. Al quitarlo, se actualiza sola. |
| Catálogo al día | Crea o edita un producto en la web → en la app, "Actualizar catálogo" o tira hacia abajo en Productos. |
| Cerrar sesión | Más → Cerrar sesión → confirma. Borra la sesión y el catálogo de esa tienda del teléfono. |

En Expo Go, abrir la app **en** modo avión no funciona (Expo Go baja el código de Metro).
Una app instalada (build de prueba, M7) sí abre sin red; esa ruta la cubren las pruebas de
`src/session/auth.test.ts`.

## 6. Pruebas automáticas

```bash
cd apps/mobile
pnpm typecheck
pnpm lint
pnpm test
```

Las del catálogo corren contra SQLite de verdad (sql.js), no un doble.
