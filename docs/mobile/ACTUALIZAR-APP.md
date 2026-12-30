# Llevar los cambios a la app del celular

Rutina para que el APK instalado tenga lo último de `main`. Hay dos caminos: una
**actualización** (1–2 minutos, sin reinstalar) o un **build** (APK nuevo, ~15–30 minutos).

## Carpeta

Usa una copia del repo solo para esto, sin cambios propios: `~/inventory-app-apk`.
Si no la tienes:

```bash
git clone https://github.com/Jhoshoa/inventory-app.git ~/inventory-app-apk
```

## Pasos

1. Mergea los PRs a `main`.
2. Pon la carpeta al día:

   ```bash
   cd ~/inventory-app-apk && git pull && pnpm install
   ```

3. Entra a la app móvil. **Siempre desde aquí, nunca desde la raíz del repo:**

   ```bash
   cd apps/mobile
   ```

4. Elige según lo que cambió:

| Qué cambió | Comando | En el celular |
|---|---|---|
| Pantallas, textos, estilos, lógica, `@inventory/core` (casi todo) | `pnpm run update:preview --message "qué cambió"` | Abre la app, ciérrala del todo y vuelve a abrirla |
| Librería nueva con código nativo, permisos, ícono, nombre, splash, versión de Expo | `pnpm dlx eas-cli build -p android --profile preview` | Descarga el APK del enlace y instálalo encima, sin desinstalar |

¿No sabes cuál? Corre primero `update:preview`. Si dice que **no hay builds compatibles**, el
cambio fue nativo: toca el build.

Los dos scripts ya apuntan a la API de producción (`api.tutiendamiga.digital`). No corras
`eas update` a mano sin el script: armaría la app contra el backend local.

## Señales de que estás en la carpeta equivocada

Cancela con **Ctrl+C** si el CLI:

- dice `Generated eas.json` o `EAS project not configured`,
- pregunta *What would you like your Android application id to be?* (el id es `digital.tutiendamiga.app` y ya está en `app.config.ts`),
- avisa *Expo SDK < 41*,
- quiere generar un **keystore** nuevo (*Generate a new Android Keystore?*).

Pasa al correrlo en la raíz del repo. Ahí deja un `eas.json` y un `app.json` que no van:

```bash
cd ~/inventory-app-apk && git rm --cached -q eas.json; rm -f eas.json app.json
```

Después vuelve al paso 3.

## Cuidado con las credenciales

El keystore de `digital.tutiendamiga.app` (expo.dev → proyecto → Credentials → Android) firma
la app. Si se pierde, Google Play no acepta más versiones de esa app. **No lo borres ni
generes otro.** Un keystore de otro id (por ejemplo `com.josoe.inventoryapp`, de un intento en la
carpeta equivocada) sí se puede borrar.

## Play Store

Lo mismo con el canal `production`:

- Actualización: `pnpm run update:production --message "…"`.
- Build: `pnpm dlx eas-cli build -p android --profile production` (genera un `.aab` para Play, no un APK).
